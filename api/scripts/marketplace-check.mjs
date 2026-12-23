import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const base = process.env.API_URL || 'http://127.0.0.1:3001';
async function call(path, method = 'GET', body, cookie = '') {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  assert.ok(r.ok, method + ' ' + path + ' ' + r.status + ' ' + JSON.stringify(data));
  return { data, cookie: r.headers.get('set-cookie')?.split(';')[0] };
}
async function register(name) {
  return (await call('/api/auth/register','POST', { name, farmName: name + ' Farm', email: randomUUID() + '@example.test', password: 'farm-market-test-password-2026' })).cookie;
}
const seller = await register('Seller');
const buyer = await register('Buyer');
const field = (await call('/api/fields','POST',{ name: 'Field A', areaHectares: 2 },seller)).data;
const cycle = (await call('/api/cycles','POST',{ fieldId: field.id, cropName: 'Beans', season: '2026-A', plantedOn: '2026-01-01' },seller)).data;
const harvest = (await call('/api/harvests','POST',{ cropCycleId: cycle.id, harvestedOn: '2026-04-01', quantityKg: 100 },seller)).data;
const listing = (await call('/api/market/listings','POST',{ harvestId: harvest.id, productName: 'Beans', category: 'Legumes', pricePerKg: 2, minOrderKg: 5 },seller)).data;
const order = (await call('/api/market/orders','POST',{ listingId: listing.id, quantityKg: 10, deliveryAddress: 'Main road 12' },buyer)).data;
const offer = (await call('/api/market/orders/' + order.id + '/offers','POST',{ quantityKg: 12, pricePerKg: 1.8 },seller)).data;
await call('/api/market/orders/' + order.id + '/offers/' + offer.id,'POST',{ accept: true },buyer);
await call('/api/market/orders/' + order.id + '/messages','POST',{ message: 'Delivery on Monday.' },buyer);
await call('/api/market/orders/' + order.id + '/delivery','POST',{ transporter: 'Farm transport', vehicle: 'Truck 1' },seller);
for (const action of ['prepare','dispatch','deliver']) await call('/api/market/orders/' + order.id + '/actions','POST',{ action },seller);
await call('/api/market/orders/' + order.id + '/actions','POST',{ action: 'confirm' },buyer);
await call('/api/market/orders/' + order.id + '/payments','POST',{ method: 'cash', reference: 'receipt-1', amount: 21.6 },seller);
await call('/api/market/orders/' + order.id + '/reviews','POST',{ rating: 5, comment: 'Delivered' },buyer);
const conversation = (await call('/api/market/orders/' + order.id + '/conversation','GET',undefined,seller)).data;
assert.equal(conversation.messages.length, 1);
assert.equal(conversation.payments.length, 1);
assert.equal(conversation.delivery.transporter, 'Farm transport');
assert.equal((await call('/api/market/analytics','GET',undefined,seller)).data.length, 1);
const listings = (await call('/api/market/listings')).data;
assert.equal(Number(listings.find(x => x.id === listing.id).available_kg), 88);
console.log('FarmConnect marketplace workflow passed.');
