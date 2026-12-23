import { randomUUID } from 'node:crypto';
import type { Express, RequestHandler } from 'express';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

const listingInput = z.object({
  harvestId: z.string().uuid(), productName: z.string().trim().min(2).max(120),
  variety: z.string().trim().max(120).default(''), category: z.string().trim().min(2).max(80),
  pricePerKg: z.number().positive().max(9999999999), minOrderKg: z.number().positive().max(99999999999),
  description: z.string().max(4000).default(''), storageRequirements: z.string().max(1000).default('')
});
const orderInput = z.object({ listingId: z.string().uuid(), quantityKg: z.number().positive().max(99999999999), deliveryAddress: z.string().trim().min(5).max(1000) });
const actionInput = z.object({ action: z.enum(['accept','reject','prepare','dispatch','deliver','confirm','cancel']), reason: z.string().max(1000).default('') });
class MarketError extends Error { constructor(public status: number, message: string) { super(message); } }
async function transaction<T>(pool: Pool, run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try { await client.query('BEGIN'); const result = await run(client); await client.query('COMMIT'); return result; }
  catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}
async function activity(client: PoolClient, order: string, actor: string, action: string, detail = '') {
  await client.query('INSERT INTO order_activity(id,order_id,actor_id,action,detail) VALUES($1,$2,$3,$4,$5)', [randomUUID(),order,actor,action,detail]);
}
export function registerMarketplace(app: Express, getPool: () => Pool, auth: RequestHandler) {
  const handle = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
    try { await fn(req, res, next); }
    catch (error) {
      if (error instanceof MarketError) { res.status(error.status).json({ error: error.message }); return; }
      if (error instanceof z.ZodError) { res.status(422).json({ error: error.issues.map(i => i.message).join(' ') }); return; }
      next(error);
    }
  };
  app.get('/api/market/listings', handle(async (req, res) => {
    const query = String(req.query.q || '').slice(0,120);
    const category = String(req.query.category || '').slice(0,80);
    const result = await getPool().query("SELECT l.*, f.name AS farm_name, f.country_code FROM market_listings l JOIN farms f ON f.id=l.farm_id WHERE l.available_kg >= l.min_order_kg AND l.product_name ILIKE $1 AND ($2='' OR l.category=$2) ORDER BY l.created_at DESC LIMIT 100", ['%' + query + '%',category]);
    res.json(result.rows);
  }));
  app.post('/api/market/listings', auth, handle(async (req, res) => {
    const d = listingInput.parse(req.body);
    const harvest = await getPool().query('SELECT h.id,h.quantity_kg,farm.id AS farm_id FROM harvest_lots h JOIN crop_cycles c ON c.id=h.crop_cycle_id JOIN fields f ON f.id=c.field_id JOIN farms farm ON farm.id=f.farm_id WHERE h.id=$1 AND farm.owner_id=$2', [d.harvestId,req.userId]);
    if (!harvest.rows[0]) throw new MarketError(404,'Harvest not found.');
    if (d.minOrderKg > Number(harvest.rows[0].quantity_kg)) throw new MarketError(422,'Minimum order exceeds harvest quantity.');
    try {
      const result = await getPool().query('INSERT INTO market_listings(id,farm_id,harvest_id,product_name,variety,category,price_per_kg,min_order_kg,available_kg,description,storage_requirements) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
        [randomUUID(),harvest.rows[0].farm_id,d.harvestId,d.productName,d.variety,d.category,d.pricePerKg,d.minOrderKg,harvest.rows[0].quantity_kg,d.description,d.storageRequirements]);
      res.status(201).json(result.rows[0]);
    } catch (error: any) { if (error.code === '23505') throw new MarketError(409,'This harvest is already listed.'); throw error; }
  }));
  app.post('/api/market/orders', auth, handle(async (req, res) => {
    const d = orderInput.parse(req.body);
    const order = await transaction(getPool(), async client => {
      const listing = (await client.query('SELECT l.*, f.owner_id FROM market_listings l JOIN farms f ON f.id=l.farm_id WHERE l.id=$1 FOR UPDATE', [d.listingId])).rows[0];
      if (!listing) throw new MarketError(404,'Listing not found.');
      if (listing.owner_id === req.userId) throw new MarketError(409,'You cannot order your own listing.');
      if (d.quantityKg < Number(listing.min_order_kg) || d.quantityKg > Number(listing.available_kg)) throw new MarketError(409,'Quantity is outside the available range.');
      const id = randomUUID();
      await client.query('UPDATE market_listings SET available_kg=available_kg-$1 WHERE id=$2', [d.quantityKg,d.listingId]);
      const result = await client.query('INSERT INTO market_orders(id,listing_id,buyer_id,quantity_kg,price_per_kg,delivery_address) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [id,d.listingId,req.userId,d.quantityKg,listing.price_per_kg,d.deliveryAddress]);
      await activity(client,id,req.userId!,'submitted');
      return result.rows[0];
    });
    res.status(201).json(order);
  }));
  app.get('/api/market/orders', auth, handle(async (req, res) => {
    const result = await getPool().query("SELECT o.*, l.product_name, f.name AS farm_name, CASE WHEN f.owner_id=$1 THEN 'seller' ELSE 'buyer' END AS participant FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.buyer_id=$1 OR f.owner_id=$1 ORDER BY o.created_at DESC LIMIT 100", [req.userId]);
    res.json(result.rows);
  }));
  app.post('/api/market/orders/:id/actions', auth, handle(async (req, res) => {
    const d = actionInput.parse(req.body);
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const result = await transaction(getPool(), async client => {
      const order = (await client.query('SELECT o.*, f.owner_id AS seller_id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 FOR UPDATE', [id])).rows[0];
      if (!order || ![order.buyer_id,order.seller_id].includes(req.userId)) throw new MarketError(404,'Order not found.');
      const seller = order.seller_id === req.userId;
      const transitions: Record<string, [string,string,boolean]> = {
        accept: ['submitted','confirmed',true], reject: ['submitted','rejected',true],
        prepare: ['confirmed','prepared',true], dispatch: ['prepared','dispatched',true],
        deliver: ['dispatched','delivered',true], confirm: ['delivered','completed',false],
        cancel: ['submitted','cancelled',false]
      };
      const [from,to,bySeller] = transitions[d.action]!;
      if (order.status !== from || seller !== bySeller) throw new MarketError(409,'This action is unavailable.');
      await client.query("UPDATE order_offers SET status='closed' WHERE order_id=$1 AND status='pending'", [id]);
      if (['rejected','cancelled'].includes(to)) await client.query('UPDATE market_listings SET available_kg=available_kg+$1 WHERE id=$2', [order.quantity_kg,order.listing_id]);
      const updated = await client.query('UPDATE market_orders SET status=$1 WHERE id=$2 RETURNING *', [to,id]);
      await activity(client,id,req.userId!,to,d.reason);
      return updated.rows[0];
    });
    res.json(result);
  }));
  app.get('/api/market/orders/:id/activity', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const owned = await getPool().query('SELECT o.id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 AND (o.buyer_id=$2 OR f.owner_id=$2)', [id,req.userId]);
    if (!owned.rowCount) throw new MarketError(404,'Order not found.');
    res.json((await getPool().query('SELECT action,detail,created_at FROM order_activity WHERE order_id=$1 ORDER BY created_at', [id])).rows);
  }));
  app.get('/api/market/orders/:id/offers', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const visible = await getPool().query('SELECT o.id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 AND (o.buyer_id=$2 OR f.owner_id=$2)', [id,req.userId]);
    if (!visible.rowCount) throw new MarketError(404,'Order not found.');
    res.json((await getPool().query('SELECT * FROM order_offers WHERE order_id=$1 ORDER BY created_at DESC', [id])).rows);
  }));
  app.post('/api/market/orders/:id/offers', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const d = z.object({ quantityKg: z.number().positive().max(99999999999), pricePerKg: z.number().positive().max(9999999999) }).parse(req.body);
    const offer = await transaction(getPool(), async client => {
      const o = (await client.query('SELECT o.*, f.owner_id AS seller_id, l.min_order_kg FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 FOR UPDATE', [id])).rows[0];
      if (!o || o.seller_id !== req.userId) throw new MarketError(404,'Order not found.');
      if (o.status !== 'submitted' || d.quantityKg < Number(o.min_order_kg)) throw new MarketError(409,'Offer is unavailable.');
      const pending = await client.query("SELECT id FROM order_offers WHERE order_id=$1 AND status='pending'", [id]);
      if (pending.rowCount) throw new MarketError(409,'An offer is already pending.');
      const result = await client.query('INSERT INTO order_offers(id,order_id,quantity_kg,price_per_kg) VALUES($1,$2,$3,$4) RETURNING *', [randomUUID(),id,d.quantityKg,d.pricePerKg]);
      await activity(client,id,req.userId!,'offer_proposed');
      return result.rows[0];
    });
    res.status(201).json(offer);
  }));
  app.post('/api/market/orders/:id/offers/:offerId', auth, handle(async (req, res) => {
    const id = String(req.params.id), offerId = String(req.params.offerId);
    if (!z.string().uuid().safeParse(id).success || !z.string().uuid().safeParse(offerId).success) throw new MarketError(400,'Invalid ID.');
    const { accept } = z.object({ accept: z.boolean() }).parse(req.body);
    await transaction(getPool(), async client => {
      const o = (await client.query('SELECT * FROM market_orders WHERE id=$1 FOR UPDATE', [id])).rows[0];
      if (!o || o.buyer_id !== req.userId) throw new MarketError(404,'Order not found.');
      const offer = (await client.query("SELECT * FROM order_offers WHERE id=$1 AND order_id=$2 AND status='pending'", [offerId,id])).rows[0];
      if (!offer || o.status !== 'submitted') throw new MarketError(409,'Offer is unavailable.');
      if (accept) {
        const listing = (await client.query('SELECT * FROM market_listings WHERE id=$1 FOR UPDATE', [o.listing_id])).rows[0];
        const remaining = Number(listing.available_kg) + Number(o.quantity_kg) - Number(offer.quantity_kg);
        if (remaining < 0) throw new MarketError(409,'Insufficient available quantity.');
        await client.query('UPDATE market_listings SET available_kg=$1 WHERE id=$2', [remaining,o.listing_id]);
        await client.query("UPDATE market_orders SET quantity_kg=$1,price_per_kg=$2,status='confirmed' WHERE id=$3", [offer.quantity_kg,offer.price_per_kg,id]);
      }
      await client.query('UPDATE order_offers SET status=$1 WHERE id=$2', [accept ? 'accepted' : 'rejected',offerId]);
      await activity(client,id,req.userId!,accept ? 'offer_accepted' : 'offer_rejected');
    });
    res.json({ ok: true });
  }));
  app.post('/api/market/orders/:id/payments', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const d = z.object({ method: z.enum(['cash','bank_transfer']), reference: z.string().trim().min(1).max(120), amount: z.number().positive().max(999999999999) }).parse(req.body);
    await transaction(getPool(), async client => {
      const o = (await client.query('SELECT o.*, f.owner_id AS seller_id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 FOR UPDATE', [id])).rows[0];
      if (!o || o.seller_id !== req.userId) throw new MarketError(404,'Order not found.');
      if (!['confirmed','prepared','dispatched','delivered','completed'].includes(o.status)) throw new MarketError(409,'Order is not confirmed.');
      const totals = (await client.query('SELECT COALESCE(SUM(amount),0) AS paid, ROUND($2::numeric * $3::numeric,2) AS total FROM order_payments WHERE order_id=$1', [id,o.quantity_kg,o.price_per_kg])).rows[0];
      if (Math.round((Number(totals.paid) + d.amount) * 100) > Math.round(Number(totals.total) * 100)) throw new MarketError(409,'Payment exceeds order total.');
      await client.query('INSERT INTO order_payments(id,order_id,method,reference,amount) VALUES($1,$2,$3,$4,$5)', [randomUUID(),id,d.method,d.reference,d.amount]);
      await activity(client,id,req.userId!,'payment_recorded',d.reference);
    });
    res.status(201).json({ ok: true });
  }));
  app.get('/api/market/orders/:id/conversation', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const visible = await getPool().query('SELECT o.id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 AND (o.buyer_id=$2 OR f.owner_id=$2)', [id,req.userId]);
    if (!visible.rowCount) throw new MarketError(404,'Order not found.');
    const [messages, delivery, payments] = await Promise.all([
      getPool().query('SELECT m.id,m.message,m.created_at,u.name AS sender FROM order_messages m JOIN users u ON u.id=m.sender_id WHERE m.order_id=$1 ORDER BY m.created_at', [id]),
      getPool().query('SELECT * FROM order_deliveries WHERE order_id=$1', [id]),
      getPool().query('SELECT method,reference,amount,created_at FROM order_payments WHERE order_id=$1 ORDER BY created_at', [id])
    ]);
    res.json({ messages: messages.rows, delivery: delivery.rows[0] || null, payments: payments.rows });
  }));
  app.post('/api/market/orders/:id/messages', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const { message } = z.object({ message: z.string().trim().min(1).max(4000) }).parse(req.body);
    const visible = await getPool().query('SELECT o.id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 AND (o.buyer_id=$2 OR f.owner_id=$2)', [id,req.userId]);
    if (!visible.rowCount) throw new MarketError(404,'Order not found.');
    await getPool().query('INSERT INTO order_messages(id,order_id,sender_id,message) VALUES($1,$2,$3,$4)', [randomUUID(),id,req.userId,message]);
    res.status(201).json({ ok: true });
  }));
  app.post('/api/market/orders/:id/delivery', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const d = z.object({ transporter: z.string().trim().min(1).max(160), vehicle: z.string().max(120).default(''),
      estimatedOn: z.iso.date().nullable().optional(), proofReference: z.string().max(200).default('') }).parse(req.body);
    const owned = await getPool().query("SELECT o.id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 AND f.owner_id=$2 AND o.status IN ('confirmed','prepared','dispatched','delivered')", [id,req.userId]);
    if (!owned.rowCount) throw new MarketError(404,'Eligible order not found.');
    await getPool().query('INSERT INTO order_deliveries(order_id,transporter,vehicle,estimated_on,proof_reference) VALUES($1,$2,$3,$4,$5) ON CONFLICT(order_id) DO UPDATE SET transporter=EXCLUDED.transporter,vehicle=EXCLUDED.vehicle,estimated_on=EXCLUDED.estimated_on,proof_reference=EXCLUDED.proof_reference,updated_at=now()', [id,d.transporter,d.vehicle,d.estimatedOn || null,d.proofReference]);
    res.json({ ok: true });
  }));
  app.post('/api/market/orders/:id/reviews', auth, handle(async (req, res) => {
    const id = String(req.params.id);
    if (!z.string().uuid().safeParse(id).success) throw new MarketError(400,'Invalid order ID.');
    const d = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().max(2000).default('') }).parse(req.body);
    const eligible = await getPool().query("SELECT o.id FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE o.id=$1 AND o.status='completed' AND (o.buyer_id=$2 OR f.owner_id=$2)", [id,req.userId]);
    if (!eligible.rowCount) throw new MarketError(404,'Completed order not found.');
    try { await getPool().query('INSERT INTO order_reviews(id,order_id,author_id,rating,comment) VALUES($1,$2,$3,$4,$5)', [randomUUID(),id,req.userId,d.rating,d.comment]); }
    catch (error: any) { if (error.code === '23505') throw new MarketError(409,'You already reviewed this order.'); throw error; }
    res.status(201).json({ ok: true });
  }));
  app.get('/api/market/analytics', auth, handle(async (req, res) => {
    const result = await getPool().query("SELECT l.product_name,COUNT(*)::int AS orders,COALESCE(SUM(o.quantity_kg),0) AS sold_kg,AVG(o.price_per_kg) AS average_price FROM market_orders o JOIN market_listings l ON l.id=o.listing_id JOIN farms f ON f.id=l.farm_id WHERE f.owner_id=$1 AND o.status='completed' GROUP BY l.product_name ORDER BY sold_kg DESC", [req.userId]);
    res.json(result.rows);
  }));
}
