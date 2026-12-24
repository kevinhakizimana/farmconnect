import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Sprout, Wheat, LandPlot, Scale, Plus, LogOut } from 'lucide-react';
import './style.css';
import Marketplace from './Marketplace';

const api = import.meta.env.VITE_API_URL || 'http://localhost:3001';
type RecordData = Record<string, any>;
type Dashboard = { farm: RecordData; fields: RecordData[]; cycles: RecordData[]; harvests: RecordData[]; summary: RecordData };
async function call(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`${api}${path}`, { method, credentials: 'include', headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  if (response.status === 204) return null;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function App() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mode, setMode] = useState<'login'|'register'>('login');
  const [form, setForm] = useState<'field'|'cycle'|'harvest'|null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = async () => setData(await call('/api/farm'));
  useEffect(() => { refresh().catch(() => {}).finally(() => setLoading(false)); }, []);
  async function submit(event: React.FormEvent<HTMLFormElement>, action: string) {
    event.preventDefault(); setError(''); setBusy(true);
    const values: RecordData = Object.fromEntries(new FormData(event.currentTarget));
    if ('areaHectares' in values) values.areaHectares = Number(values.areaHectares);
    if ('quantityKg' in values) values.quantityKg = Number(values.quantityKg);
    if (values.targetHarvestOn === '') values.targetHarvestOn = null;
    if (values.countryCode === '') delete values.countryCode;
    try { await call(action, 'POST', values); await refresh(); setForm(null); }
    catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  async function logout() { try { await call('/api/auth/logout', 'POST'); setData(null); setForm(null); setError(''); } catch (e) { setError((e as Error).message); } }
  async function complete(id: string) { try { await call(`/api/cycles/${id}/status`, 'PATCH', { status: 'complete' }); await refresh(); } catch (e) { setError((e as Error).message); } }
  const input = (label: string, name: string, type = 'text', required = true) => <label>{label}<input name={name} type={type} required={required} min={type === 'number' ? '0.001' : undefined} step={type === 'number' ? 'any' : undefined}/></label>;
  return <main><header><div className="brand"><Sprout size={28}/><strong>FarmConnect</strong></div>{data && <button className="quiet" onClick={logout}><LogOut size={17}/> Sign out</button>}</header>
    {error && <p role="alert" className="error">{error}</p>}
    {loading ? <p>Loading workspace…</p> : !data ? <section className="auth"><div className="eyebrow">AGRICULTURAL MARKETPLACE</div><h1>Grow with a clear plan.</h1><p>Manage harvests, publish produce and trade with buyers.</p><form onSubmit={e => submit(e, `/api/auth/${mode}`)}>
      {mode === 'register' && <>{input('Your name','name')}{input('Farm name','farmName')}{input('Country code (optional)','countryCode','text',false)}</>}
      {input('Email','email','email')}{input('Password','password','password')}<button disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create workspace'}</button></form><button className="quiet" onClick={() => {setMode(mode === 'login' ? 'register' : 'login'); setError('');}}>{mode === 'login' ? 'Create an account' : 'Already have an account? Sign in'}</button></section> : <>
      <section className="hero"><div className="eyebrow">FARM WORKSPACE</div><h1>{data.farm.name}</h1><p>Field activity and harvest overview</p></section>
      <div className="metrics">{[[LandPlot,'Active fields',data.summary.active_fields],[Wheat,'Crop cycles',data.summary.active_cycles],[Scale,'Harvested (kg)',Number(data.summary.harvested_kg).toLocaleString()]].map(([Icon,label,value]: any) => <article key={label}><Icon size={22}/><span>{label}</span><strong>{value}</strong></article>)}</div>
      <nav>{(['field','cycle','harvest'] as const).map(item => <button key={item} onClick={() => {setForm(form === item ? null : item); setError('');}}><Plus size={16}/> Add {item}</button>)}</nav>
      {form && <section className="panel"><h2>Add {form}</h2><form onSubmit={e => submit(e, `/api/${form === 'field' ? 'fields' : form === 'cycle' ? 'cycles' : 'harvests'}`)}>
        {form === 'field' && <>{input('Field name','name')}{input('Area (hectares)','areaHectares','number')}{input('Soil type','soilType','text',false)}</>}
        {form === 'cycle' && <><label>Field<select name="fieldId" required><option value="">Select a field</option>{data.fields.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select></label>{input('Crop','cropName')}{input('Variety','variety','text',false)}{input('Season','season')}{input('Planted on','plantedOn','date')}{input('Target harvest','targetHarvestOn','date',false)}</>}
        {form === 'harvest' && <><label>Crop cycle<select name="cropCycleId" required><option value="">Select a cycle</option>{data.cycles.filter(c => !['complete','cancelled'].includes(c.status)).map(c => <option key={c.id} value={c.id}>{c.crop_name} · {c.field_name} · {c.season}</option>)}</select></label>{input('Harvest date','harvestedOn','date')}{input('Quantity (kg)','quantityKg','number')}<label>Grade<select name="grade"><option>ungraded</option><option>premium</option><option>standard</option><option>processing</option></select></label>{input('Storage location','storageLocation','text',false)}</>}
        <button disabled={busy}>Save {form}</button></form></section>}
      <section className="panel"><h2>Fields</h2>{data.fields.length ? data.fields.map(f => <div className="row" key={f.id}><strong>{f.name}</strong><span>{f.area_hectares} ha · {f.soil_type || 'Soil unspecified'}</span></div>) : <p>No fields yet.</p>}</section>
      <section className="panel"><h2>Crop cycles</h2>{data.cycles.length ? data.cycles.map(c => <div className="row" key={c.id}><strong>{c.crop_name} · {c.field_name}</strong><span>{c.season} · {c.status}</span>{!['complete','cancelled'].includes(c.status) && <button className="quiet" onClick={() => complete(c.id)}>Complete</button>}</div>) : <p>No crop cycles yet.</p>}</section>
      <section className="panel"><h2>Recent harvests</h2>{data.harvests.length ? data.harvests.map(h => <div className="row" key={h.id}><strong>{h.crop_name} · {h.quantity_kg} kg</strong><span>{h.lot_code} · {h.grade}</span></div>) : <p>No harvests yet.</p>}</section>
      <Marketplace call={call} harvests={data.harvests as any}/>
    </>}
  </main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
