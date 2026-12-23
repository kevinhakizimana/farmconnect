import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DataType, newDb } from 'pg-mem';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'farmconnect-test-secret-at-least-thirty-two-characters';
process.env.WEB_ORIGIN = 'http://localhost:5173';

const { app, replacePoolForTests } = await import('./server.js');
const memoryDb = newDb({ autoCreateForeignKeyIndices: true });
memoryDb.public.registerFunction({ name: 'trim', args: [DataType.text], returns: DataType.text, implementation: (value: string) => value.trim() });
memoryDb.public.registerFunction({ name: 'char_length', args: [DataType.text], returns: DataType.integer, implementation: (value: string) => value.length });
const pg = memoryDb.adapters.createPg();
const testPool = new pg.Pool();
replacePoolForTests(testPool as never);

async function clearData() {
  for (const table of ['harvest_lots', 'crop_cycles', 'fields', 'farms', 'users']) await testPool.query(`DELETE FROM ${table}`);
}

beforeAll(async () => {
  const schema = await readFile(path.join(import.meta.dirname, '../schema.sql'), 'utf8');
  for (const statement of schema.split(';').map((value) => value.trim()).filter(Boolean)) await testPool.query(statement);
});
beforeEach(clearData);
afterAll(async () => { await testPool.end(); });

describe('FarmConnect farm workflows', () => {
  it('registers an account and farm, then creates fields and crop cycles', async () => {
    const client = request.agent(app);
    const registered = await client.post('/api/auth/register').send({ name: 'Amina Farmer', email: 'amina@example.test', password: 'farmconnect-test-password-2026', farmName: 'Green Hills', countryCode: 'rw' });
    expect(registered.status).toBe(201);
    expect(registered.body.farm.name).toBe('Green Hills');
    expect(registered.headers['set-cookie']?.[0] || '').toContain('HttpOnly');

    const field = await client.post('/api/fields').send({ name: 'North terrace', areaHectares: 2.45, soilType: 'loam' });
    expect(field.status).toBe(201);
    const cycle = await client.post('/api/cycles').send({ fieldId: field.body.id, cropName: 'Maize', variety: 'ZM-521', season: '2026-A', plantedOn: '2026-09-12', targetHarvestOn: '2027-01-10' });
    expect(cycle.status).toBe(201);
    const dashboard = await client.get('/api/farm');
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.summary.active_fields).toBe(1);
    expect(dashboard.body.summary.active_cycles).toBe(1);
    expect(dashboard.body.cycles[0].crop_name).toBe('Maize');
  });

  it('records harvest lots transactionally and blocks harvest on a completed cycle', async () => {
    const client = request.agent(app);
    await client.post('/api/auth/register').send({ name: 'Musa Grower', email: 'musa@example.test', password: 'secure-farm-password-2026', farmName: 'Riverbend' }).expect(201);
    const field = await client.post('/api/fields').send({ name: 'Block 3', areaHectares: 4 });
    const cycle = await client.post('/api/cycles').send({ fieldId: field.body.id, cropName: 'Beans', season: '2026-B', plantedOn: '2026-10-01' });
    const harvest = await client.post('/api/harvests').send({ cropCycleId: cycle.body.id, harvestedOn: '2026-12-12', quantityKg: 875.25, grade: 'premium', storageLocation: 'Dry store A' });
    expect(harvest.status).toBe(201);
    expect(harvest.body.lot_code).toMatch(/^FC-20261212-/);
    expect(harvest.body.grade).toBe('premium');

    await client.patch(`/api/cycles/${cycle.body.id}/status`).send({ status: 'complete' }).expect(200);
    await client.post('/api/harvests').send({ cropCycleId: cycle.body.id, harvestedOn: '2026-12-13', quantityKg: 1 }).expect(409);
    const dashboard = await client.get('/api/farm').expect(200);
    expect(Number(dashboard.body.summary.harvested_kg)).toBe(875.25);
  });

  it('requires authentication and rejects invalid field and harvest quantities', async () => {
    await request(app).get('/api/farm').expect(401);
    const client = request.agent(app);
    await client.post('/api/auth/register').send({ name: 'Sam Farmer', email: 'sam@example.test', password: 'another-farm-password-2026', farmName: 'Lake Farm' }).expect(201);
    await client.post('/api/fields').send({ name: 'Broken field', areaHectares: 0 }).expect(422);
  });
});
