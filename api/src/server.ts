import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import { Pool, type PoolClient } from 'pg';
import { z } from 'zod';
import { registerMarketplace } from './marketplace.js';

const jwtSecret = process.env.JWT_SECRET || '';
if (jwtSecret.length < 32) throw new Error('JWT_SECRET must contain at least 32 characters.');

export let pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: true } : undefined,
});

export function replacePoolForTests(testPool: Pool) {
  pool = testPool;
}

export const app = express();
const cookieName = 'farmconnect_session';
const allowedOrigin = process.env.WEB_ORIGIN || 'http://localhost:5173';

app.disable('x-powered-by');
app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
app.use(cors({ origin: allowedOrigin, credentials: true, methods: ['GET', 'POST', 'PATCH'], allowedHeaders: ['Content-Type'] }));
app.use(express.json({ limit: '50kb', strict: true }));
app.use(cookieParser());

const loginLimit = rateLimit({ windowMs: 10 * 60 * 1000, limit: 8, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Too many sign-in attempts. Try again in ten minutes.' } });

function sessionCookie(res: Response, token: string) {
  res.cookie(cookieName, token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: 8 * 60 * 60 * 1000 });
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[cookieName];
  if (!token) return res.status(401).json({ error: 'Sign in to continue.' });
  try {
    const payload = jwt.verify(token, jwtSecret, { issuer: 'farmconnect', algorithms: ['HS256'] }) as jwt.JwtPayload;
    if (typeof payload.sub !== 'string') return res.status(401).json({ error: 'Session is invalid.' });
    req.userId = payload.sub;
    next();
  } catch {
    res.clearCookie(cookieName, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' });
    return res.status(401).json({ error: 'Session is invalid or expired.' });
  }
}

const registerSchema = z.object({ name: z.string().trim().min(2).max(120), email: z.string().trim().email().max(255).transform((value) => value.toLowerCase()), password: z.string().min(12).max(128), farmName: z.string().trim().min(2).max(160), countryCode: z.string().regex(/^[A-Za-z]{2}$/).optional() });
const loginSchema = z.object({ email: z.string().trim().email().transform((value) => value.toLowerCase()), password: z.string().min(1).max(128) });
const fieldSchema = z.object({ name: z.string().trim().min(2).max(120), areaHectares: z.number().positive().max(1_000_000), soilType: z.string().trim().max(120).optional().default('') });
const cycleSchema = z.object({ fieldId: z.string().uuid(), cropName: z.string().trim().min(2).max(120), variety: z.string().trim().max(120).optional().default(''), season: z.string().trim().min(4).max(40), plantedOn: z.iso.date(), targetHarvestOn: z.iso.date().nullable().optional(), notes: z.string().trim().max(2000).optional().default('') }).refine((value) => !value.targetHarvestOn || value.targetHarvestOn >= value.plantedOn, { path: ['targetHarvestOn'], message: 'Target harvest date cannot be before planting.' });
const harvestSchema = z.object({ cropCycleId: z.string().uuid(), harvestedOn: z.iso.date(), quantityKg: z.number().positive().max(999_999_999.999), grade: z.enum(['ungraded', 'premium', 'standard', 'processing']).default('ungraded'), storageLocation: z.string().trim().max(160).optional().default(''), notes: z.string().trim().max(2000).optional().default('') });
const statusSchema = z.object({ status: z.enum(['planned', 'growing', 'harvesting', 'complete', 'cancelled']) });

registerMarketplace(app, () => pool, requireAuth);

app.get('/health', async (_req, res, next) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ok', database: 'connected' }); }
  catch (error) { next(error); }
});

app.post('/api/auth/register', loginLimit, async (req, res, next) => {
  let client: PoolClient | undefined;
  try {
    const data = registerSchema.parse(req.body);
    client = await pool.connect();
    await client.query('BEGIN');
    const userId = crypto.randomUUID();
    const farmId = crypto.randomUUID();
    const passwordHash = await argon2.hash(data.password, { type: argon2.argon2id, memoryCost: 65_536, timeCost: 3, parallelism: 1 });
    const user = await client.query('INSERT INTO users (id, name, email, password_hash) VALUES ($1, $2, $3, $4) RETURNING id, name, email', [userId, data.name, data.email, passwordHash]);
    const farm = await client.query('INSERT INTO farms (id, owner_id, name, country_code) VALUES ($1, $2, $3, $4) RETURNING id, name, country_code, time_zone', [farmId, userId, data.farmName, data.countryCode?.toUpperCase() || null]);
    await client.query('COMMIT');
    const token = jwt.sign({}, jwtSecret, { subject: userId, issuer: 'farmconnect', algorithm: 'HS256', expiresIn: '8h' });
    sessionCookie(res, token);
    res.status(201).json({ user: user.rows[0], farm: farm.rows[0] });
  } catch (error: any) {
    if (client) await client.query('ROLLBACK').catch(() => undefined);
    if (error?.code === '23505') return res.status(409).json({ error: 'An account with that email already exists.' });
    next(error);
  } finally { client?.release(); }
});

app.post('/api/auth/login', loginLimit, async (req, res, next) => {
  try {
    const data = loginSchema.parse(req.body);
    const result = await pool.query('SELECT id, name, email, password_hash FROM users WHERE email = $1', [data.email]);
    const user = result.rows[0];
    if (!user || !(await argon2.verify(user.password_hash, data.password))) return res.status(401).json({ error: 'Email or password is incorrect.' });
    const farm = await pool.query('SELECT id, name, country_code, time_zone FROM farms WHERE owner_id = $1 ORDER BY created_at LIMIT 1', [user.id]);
    if (!farm.rows[0]) return res.status(409).json({ error: 'No farm workspace is associated with this account.' });
    sessionCookie(res, jwt.sign({}, jwtSecret, { subject: user.id, issuer: 'farmconnect', algorithm: 'HS256', expiresIn: '8h' }));
    res.json({ user: { id: user.id, name: user.name, email: user.email }, farm: farm.rows[0] });
  } catch (error) { next(error); }
});

app.post('/api/auth/logout', requireAuth, (_req, res) => {
  res.clearCookie(cookieName, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' });
  res.status(204).end();
});

app.get('/api/farm', requireAuth, async (req, res, next) => {
  try {
    const farmResult = await pool.query('SELECT id, name, country_code, time_zone, created_at FROM farms WHERE owner_id = $1 ORDER BY created_at LIMIT 1', [req.userId]);
    const farm = farmResult.rows[0];
    if (!farm) return res.status(404).json({ error: 'Farm workspace not found.' });
    const [fields, cycles, harvests, fieldTotals, cycleTotals, harvestTotals] = await Promise.all([
      pool.query('SELECT f.id, f.name, f.area_hectares, f.soil_type, f.active, f.created_at FROM fields f WHERE f.farm_id = $1 ORDER BY f.name', [farm.id]),
      pool.query('SELECT c.id, c.field_id, f.name AS field_name, c.crop_name, c.variety, c.season, c.planted_on, c.target_harvest_on, c.status, c.notes FROM crop_cycles c JOIN fields f ON f.id = c.field_id WHERE f.farm_id = $1 ORDER BY c.created_at DESC LIMIT 50', [farm.id]),
      pool.query('SELECT h.id, h.lot_code, h.harvested_on, h.quantity_kg, h.grade, h.storage_location, h.notes, c.crop_name, c.season, f.name AS field_name FROM harvest_lots h JOIN crop_cycles c ON c.id = h.crop_cycle_id JOIN fields f ON f.id = c.field_id WHERE f.farm_id = $1 ORDER BY h.harvested_on DESC, h.created_at DESC LIMIT 50', [farm.id]),
      pool.query('SELECT COUNT(*)::int AS active_fields, COALESCE(SUM(area_hectares),0)::numeric(14,3) AS area_hectares FROM fields WHERE farm_id=$1 AND active=true', [farm.id]),
      pool.query("SELECT COUNT(*)::int AS active_cycles FROM crop_cycles c JOIN fields f ON f.id=c.field_id WHERE f.farm_id=$1 AND c.status IN ('planned','growing','harvesting')", [farm.id]),
      pool.query('SELECT COALESCE(SUM(h.quantity_kg),0)::numeric(16,3) AS harvested_kg FROM harvest_lots h JOIN crop_cycles c ON c.id=h.crop_cycle_id JOIN fields f ON f.id=c.field_id WHERE f.farm_id=$1', [farm.id]),
    ]);
    const fieldRows = await Promise.all(fields.rows.map(async (field) => {
      const count = await pool.query('SELECT COUNT(*)::int AS count FROM crop_cycles WHERE field_id=$1', [field.id]);
      return { ...field, cycle_count: count.rows[0].count };
    }));
    const cycleRows = await Promise.all(cycles.rows.map(async (cycle) => {
      const sum = await pool.query('SELECT COALESCE(SUM(quantity_kg),0)::numeric(14,3) AS harvested_kg FROM harvest_lots WHERE crop_cycle_id=$1', [cycle.id]);
      return { ...cycle, harvested_kg: sum.rows[0].harvested_kg };
    }));
    res.json({ farm, fields: fieldRows, cycles: cycleRows, harvests: harvests.rows, summary: { ...fieldTotals.rows[0], ...cycleTotals.rows[0], ...harvestTotals.rows[0] } });
  } catch (error) { next(error); }
});

app.post('/api/fields', requireAuth, async (req, res, next) => {
  try {
    const data = fieldSchema.parse(req.body);
    const farm = await pool.query('SELECT id FROM farms WHERE owner_id=$1 ORDER BY created_at LIMIT 1', [req.userId]);
    if (!farm.rows[0]) return res.status(404).json({ error: 'Farm workspace not found.' });
    const result = await pool.query('INSERT INTO fields (id, farm_id, name, area_hectares, soil_type) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, area_hectares, soil_type, active, created_at', [crypto.randomUUID(), farm.rows[0].id, data.name, data.areaHectares, data.soilType]);
    res.status(201).json(result.rows[0]);
  } catch (error: any) {
    if (error?.code === '23505') return res.status(409).json({ error: 'A field with that name already exists in this farm.' });
    next(error);
  }
});

app.post('/api/cycles', requireAuth, async (req, res, next) => {
  try {
    const data = cycleSchema.parse(req.body);
    const result = await pool.query('INSERT INTO crop_cycles (id, field_id, crop_name, variety, season, planted_on, target_harvest_on, notes) SELECT $1, f.id, $3, $4, $5, $6::date, $7::date, $8 FROM fields f JOIN farms farm ON farm.id=f.farm_id WHERE f.id=$2 AND farm.owner_id=$9 RETURNING id, field_id, crop_name, variety, season, planted_on, target_harvest_on, status, notes, created_at', [crypto.randomUUID(), data.fieldId, data.cropName, data.variety, data.season, data.plantedOn, data.targetHarvestOn || null, data.notes, req.userId]);
    if (!result.rowCount) return res.status(404).json({ error: 'Field not found in your farm.' });
    res.status(201).json(result.rows[0]);
  } catch (error) { next(error); }
});

app.patch('/api/cycles/:id/status', requireAuth, async (req, res, next) => {
  try {
    const { status } = statusSchema.parse(req.body);
    const owned = await pool.query('SELECT c.id FROM crop_cycles c JOIN fields f ON f.id=c.field_id JOIN farms farm ON farm.id=f.farm_id WHERE c.id=$1 AND farm.owner_id=$2', [req.params.id, req.userId]);
    if (!owned.rowCount) return res.status(404).json({ error: 'Crop cycle not found in your farm.' });
    const result = await pool.query('UPDATE crop_cycles SET status=$1 WHERE id=$2 RETURNING id, status, crop_name', [status, req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Crop cycle not found in your farm.' });
    res.json(result.rows[0]);
  } catch (error) { next(error); }
});

app.post('/api/harvests', requireAuth, async (req, res, next) => {
  const client = await pool.connect();
  try {
    const data = harvestSchema.parse(req.body);
    await client.query('BEGIN');
    const cycle = await client.query('SELECT c.id, c.status FROM crop_cycles c JOIN fields f ON f.id=c.field_id JOIN farms farm ON farm.id=f.farm_id WHERE c.id=$1 AND farm.owner_id=$2 FOR UPDATE', [data.cropCycleId, req.userId]);
    if (!cycle.rows[0]) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Crop cycle not found in your farm.' }); }
    if (cycle.rows[0].status === 'cancelled' || cycle.rows[0].status === 'complete') { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Harvests cannot be added to a cancelled or completed crop cycle.' }); }
    const code = `FC-${new Date(data.harvestedOn).toISOString().slice(0, 10).replaceAll('-', '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const result = await client.query('INSERT INTO harvest_lots (id, crop_cycle_id, lot_code, harvested_on, quantity_kg, grade, storage_location, notes) VALUES ($1,$2,$3,$4::date,$5,$6,$7,$8) RETURNING id, crop_cycle_id, lot_code, harvested_on, quantity_kg, grade, storage_location, notes, created_at', [crypto.randomUUID(), data.cropCycleId, code, data.harvestedOn, data.quantityKg, data.grade, data.storageLocation, data.notes]);
    await client.query("UPDATE crop_cycles SET status='harvesting' WHERE id=$1 AND status IN ('planned','growing')", [data.cropCycleId]);
    await client.query('COMMIT');
    res.status(201).json(result.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    next(error);
  } finally { client.release(); }
});

app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof z.ZodError) return res.status(422).json({ error: error.issues.map((issue) => issue.message).join(' '), fields: error.flatten().fieldErrors });
  if (error?.code === '23505') return res.status(409).json({ error: 'That record already exists.' });
  if (error?.code === '23503') return res.status(422).json({ error: 'A referenced record is no longer available.' });
  console.error('FarmConnect API error', error);
  res.status(500).json({ error: 'The server could not complete this request.' });
});

if (process.env.NODE_ENV !== 'test' && process.env.NO_LISTEN !== 'true' && process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3001);
  app.listen(port, () => console.log(`FarmConnect API listening on http://localhost:${port}`));
}

export async function migrate() {
  const sql = await fs.readFile(path.join(import.meta.dirname, '../schema.sql'), 'utf8');
  await pool.query(sql);
  console.log('FarmConnect PostgreSQL schema is current.');
}
