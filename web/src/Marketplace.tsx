import React, { useEffect, useState } from 'react';
type Listing = { id: string; product_name: string; farm_name: string; category: string; price_per_kg: string; min_order_kg: string; available_kg: string; description: string };
type Order = { id: string; product_name: string; quantity_kg: string; price_per_kg: string; status: string; participant: 'seller'|'buyer' };
type Harvest = { id: string; crop_name: string; quantity_kg: string; lot_code: string };
type Offer = { id: string; quantity_kg: string; price_per_kg: string; status: string };
type Call = (path: string, method?: string, body?: unknown) => Promise<any>;
export default function Marketplace({ call, harvests }: { call: Call; harvests: Harvest[] }) {
  const [listings, setListings] = useState<Listing[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<Listing|null>(null);
  const [publishing, setPublishing] = useState(false);
  const [detail, setDetail] = useState<Order|null>(null);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [activity, setActivity] = useState<{action: string; detail: string; created_at: string}[]>([]);
  const [conversation, setConversation] = useState<{ messages: {sender: string; message: string}[]; delivery: any; payments: {amount: string; method: string; reference: string}[] }>({ messages: [], delivery: null, payments: [] });
  const [analytics, setAnalytics] = useState<{product_name: string; orders: number; sold_kg: string; average_price: string}[]>([]);
  async function load(q = query) {
    try {
      const [l, o, a] = await Promise.all([call('/api/market/listings?q=' + encodeURIComponent(q)), call('/api/market/orders'), call('/api/market/analytics')]);
      setListings(l); setOrders(o); setAnalytics(a); setError('');
    } catch (e) { setError((e as Error).message); }
  }
  useEffect(() => { void load(''); }, []);
  async function send(path: string, values: unknown) {
    try { await call(path, 'POST', values); setNotice('Saved successfully.'); setError(''); await load(); return true; }
    catch (e) { setError((e as Error).message); setNotice(''); return false; }
  }
  async function publish(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); const d: any = Object.fromEntries(new FormData(e.currentTarget));
    d.pricePerKg = Number(d.pricePerKg); d.minOrderKg = Number(d.minOrderKg);
    if (await send('/api/market/listings', d)) setPublishing(false);
  }
  async function order(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); if (!selected) return;
    const d: any = Object.fromEntries(new FormData(e.currentTarget));
    if (await send('/api/market/orders', { listingId: selected.id, quantityKg: Number(d.quantityKg), deliveryAddress: d.deliveryAddress })) setSelected(null);
  }
  async function openOrder(o: Order) {
    try {
      const [f, a, c] = await Promise.all([call('/api/market/orders/' + o.id + '/offers'), call('/api/market/orders/' + o.id + '/activity'), call('/api/market/orders/' + o.id + '/conversation')]);
      setOffers(f); setActivity(a); setConversation(c); setDetail(o); setError('');
    } catch (e) { setError((e as Error).message); }
  }
  async function detailAction(path: string, body: unknown) {
    if (!detail) return;
    if (await send('/api/market/orders/' + detail.id + path, body)) {
      const fresh = await call('/api/market/orders') as Order[];
      const updated = fresh.find(o => o.id === detail.id);
      if (updated) await openOrder(updated);
    }
  }
  const actions: Record<string, string[]> = { submitted: ['accept','reject'], confirmed: ['prepare'], prepared: ['dispatch'], dispatched: ['deliver'] };
  return <section className="panel"><div className="eyebrow">AGRICULTURAL TRADE</div><h2>Marketplace</h2>
    {error && <p className="error" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <nav><button onClick={() => setPublishing(!publishing)}>Publish harvest</button></nav>
    {publishing && <form onSubmit={publish}>
      <label>Harvest<select name="harvestId" required><option value="">Choose harvest</option>{harvests.map(h => <option key={h.id} value={h.id}>{h.crop_name} · {h.lot_code}</option>)}</select></label>
      <label>Product name<input name="productName" required/></label><label>Category<input name="category" required/></label>
      <label>Variety<input name="variety"/></label><label>Price per kg<input name="pricePerKg" type="number" min="0.01" step="0.01" required/></label>
      <label>Minimum order kg<input name="minOrderKg" type="number" min="0.001" step="0.001" required/></label>
      <label>Description<input name="description"/></label><label>Storage requirements<input name="storageRequirements"/></label><button>Publish</button>
    </form>}
    <form onSubmit={e => { e.preventDefault(); void load(); }}><label>Search products<input value={query} onChange={e => setQuery(e.target.value)}/></label><button>Search</button></form>
    {listings.map(l => <div className="row" key={l.id}><strong>{l.product_name} · {l.farm_name}</strong><span>{l.available_kg} kg available · {l.price_per_kg}/kg</span><button onClick={() => setSelected(l)}>Order</button></div>)}
    {!listings.length && <p>No matching listings.</p>}
    {selected && <form onSubmit={order}><h3>Order {selected.product_name}</h3><label>Quantity kg<input name="quantityKg" type="number" min={selected.min_order_kg} max={selected.available_kg} step="0.001" required/></label>
      <label>Delivery address<input name="deliveryAddress" required/></label><button>Submit order</button><button type="button" className="quiet" onClick={() => setSelected(null)}>Cancel</button></form>}
    <h2>Orders</h2>{orders.map(o => <div className="row" key={o.id}><strong>{o.product_name} · {o.quantity_kg} kg</strong><span>{o.status} · {o.participant}</span>
      {(o.participant === 'seller' ? actions[o.status] || [] : o.status === 'submitted' ? ['cancel'] : o.status === 'delivered' ? ['confirm'] : []).map(a => <button key={a} onClick={() => void send('/api/market/orders/' + o.id + '/actions', { action: a })}>{a}</button>)}<button className="quiet" onClick={() => void openOrder(o)}>Details</button></div>)}
    {!orders.length && <p>No orders yet.</p>}
    {detail && <section className="panel"><h3>{detail.product_name} · Order details</h3>
      <button className="quiet" onClick={() => setDetail(null)}>Close</button>
      {detail.participant === 'seller' && detail.status === 'submitted' && <form onSubmit={e => {
        e.preventDefault(); const d: any = Object.fromEntries(new FormData(e.currentTarget));
        void detailAction('/offers', { quantityKg: Number(d.quantityKg), pricePerKg: Number(d.pricePerKg) });
      }}><label>Proposed quantity kg<input name="quantityKg" type="number" min="0.001" step="0.001" required/></label>
        <label>Proposed price per kg<input name="pricePerKg" type="number" min="0.01" step="0.01" required/></label><button>Send counteroffer</button></form>}
      {offers.map(f => <div className="row" key={f.id}><span>{f.quantity_kg} kg · {f.price_per_kg}/kg · {f.status}</span>
        {detail.participant === 'buyer' && f.status === 'pending' && [true,false].map(accept => <button key={String(accept)} onClick={() => void detailAction('/offers/' + f.id, { accept })}>{accept ? 'Accept' : 'Reject'}</button>)}</div>)}
      {detail.participant === 'seller' && ['confirmed','prepared','dispatched','delivered','completed'].includes(detail.status) && <form onSubmit={e => {
        e.preventDefault(); const d: any = Object.fromEntries(new FormData(e.currentTarget));
        void detailAction('/payments', { method: d.method, reference: d.reference, amount: Number(d.amount) });
      }}><label>Payment method<select name="method"><option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option></select></label>
        <label>Reference<input name="reference" required/></label><label>Received amount<input name="amount" type="number" min="0.01" step="0.01" required/></label><button>Record received payment</button></form>}
      {detail.participant === 'seller' && ['confirmed','prepared','dispatched','delivered'].includes(detail.status) && <form onSubmit={e => {
        e.preventDefault(); const d: any = Object.fromEntries(new FormData(e.currentTarget));
        void detailAction('/delivery', { transporter: d.transporter, vehicle: d.vehicle, estimatedOn: d.estimatedOn || null, proofReference: d.proofReference });
      }}><label>Transporter<input name="transporter" defaultValue={conversation.delivery?.transporter} required/></label>
        <label>Vehicle<input name="vehicle" defaultValue={conversation.delivery?.vehicle}/></label>
        <label>Estimated delivery<input name="estimatedOn" type="date" defaultValue={conversation.delivery?.estimated_on}/></label>
        <label>Proof reference<input name="proofReference" defaultValue={conversation.delivery?.proof_reference}/></label><button>Save delivery</button></form>}
      {conversation.delivery && <p>Delivery · {conversation.delivery.transporter} · {conversation.delivery.estimated_on}</p>}
      <h3>Payments</h3>{conversation.payments.map((p,i) => <p key={i}>{p.amount} · {p.method} · {p.reference}</p>)}
      {detail.status === 'completed' && <form onSubmit={e => {
        e.preventDefault(); const d: any = Object.fromEntries(new FormData(e.currentTarget));
        void detailAction('/reviews', { rating: Number(d.rating), comment: d.comment });
      }}><label>Rating<select name="rating">{[5,4,3,2,1].map(n => <option key={n}>{n}</option>)}</select></label>
        <label>Review<input name="comment"/></label><button>Submit review</button></form>}
      <h3>Conversation</h3>{conversation.messages.map((m,i) => <p key={i}><strong>{m.sender}</strong> · {m.message}</p>)}
      <form onSubmit={e => { e.preventDefault(); const d = new FormData(e.currentTarget); void detailAction('/messages', { message: d.get('message') }); }}>
        <label>Message<input name="message" required maxLength={4000}/></label><button>Send message</button></form>
      <h3>History</h3>{activity.map((a,i) => <p key={i}>{a.action} · {new Date(a.created_at).toLocaleString()} {a.detail}</p>)}
    </section>}
    <h2>Completed sales</h2>{analytics.map(a => <div className="row" key={a.product_name}><strong>{a.product_name}</strong><span>{a.orders} orders · {a.sold_kg} kg · average {a.average_price}/kg</span></div>)}
    {!analytics.length && <p>No completed sales yet.</p>}
  </section>;
}
