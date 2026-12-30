import { EnterpriseLogin, EnterpriseWorkspace, CaseAccess, type CaseSummary } from './features/Enterprise.js';
import { Deliverables } from './features/Deliverables.js';
import { Estimate } from './features/Estimate.js';
import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ScopingSessionSchema, type ScopingSession } from '../domain/index.js';
import './styles.css';
import { api, type ScopeSnapshot } from './api.js';
import { Requirements } from './features/Requirements.js';
import { Quality } from './features/Quality.js';
const areas = ['Requirements', 'PRD & Scope', 'Architecture', 'Data / Integration / AI', 'Estimate', 'Quality / Final Package'] as const;
function App() {
  const [area, setArea] = useState<(typeof areas)[number]>('Requirements');
  const [session, setSession] = useState<ScopingSession | null>(null);
  const [mode, setMode] = useState<'MOCK' | 'PILOT'>('MOCK');
  const [deployment, setDeployment] = useState<'local' | 'private' | 'enterprise' | null>(null);
  const [needsLogin,setNeedsLogin]=useState(false);
  const [username,setUsername]=useState(''),[cases,setCases]=useState<CaseSummary[]>([]);
  const [caseRole,setCaseRole]=useState<CaseSummary['role']|null>(null);
  const enterpriseMode=deployment==='enterprise';
  const privateMode = deployment === 'private'||enterpriseMode;
  async function refreshCases(){try{const available=await api('/api/sessions') as CaseSummary[];setCases(available);setSession(current=>current&&!available.some(c=>c.id===current.id)?null:current);}catch{setError('Case list unavailable. Sign in again if your session expired.');}}
  async function signOut(){try{await api('/api/auth/logout',{method:'POST'});window.location.reload();}catch{setError('Sign-out failed. Retry before leaving this browser.');}}
  const savedLabel = privateMode ? 'Saved on server' : 'Saved locally';
  const [customer, setCustomer] = useState(''); const [opportunity, setOpportunity] = useState('');
  const [loadId, setLoadId] = useState(''); const [busy, setBusy] = useState(false);
  const [server, setServer] = useState('Checking server…'); const [status, setStatus] = useState('No session loaded'); const [error, setError] = useState('');
  const [seeds, setSeeds] = useState<{ id: string; title: string }[]>([]); const [seed, setSeed] = useState('modernization'); const [scopeSnapshot, setScopeSnapshot] = useState<ScopeSnapshot | null>(null);
  // Never render a newly committed session with the previous revision's eligibility.
  // Clearing scope in a passive effect happens after the render and can briefly
  // re-enable a mutation button, only to disable it before the click dispatches.
  const scope = session && scopeSnapshot?.sessionId === session.id && scopeSnapshot.revision === session.revision
    ? scopeSnapshot : null;
  useEffect(() => { if (deployment === 'local') void api('/api/seeds').then(value => setSeeds(value as typeof seeds)).catch(() => setError('Seed list unavailable. Check the local server.')); }, [deployment]);
  useEffect(() => {
    let current = true;
    if (session) void api(`/api/sessions/${session.id}/scope`).then(value => {
      if (!current) return;
      const snapshot = value as ScopeSnapshot;
      if (snapshot.sessionId !== session.id || snapshot.revision !== session.revision) {
        setScopeSnapshot(null);
        setError('Scope status belongs to another revision. Reload the local session before continuing.');
        return;
      }
      setScopeSnapshot(snapshot);
    }).catch(() => {
      if (current) { setScopeSnapshot(null); setError('Scope status could not be loaded.'); }
    });
    return () => { current = false; };
  }, [session]);
  async function mutate(path: string, body: object = {}, method: 'POST' | 'PATCH' = 'POST') {
    if (!session) return;
    if(enterpriseMode&&caseRole==='viewer')throw Error('Your case role is read only.');
    setBusy(true); setError(''); setStatus('Saving…');
    try { const next = ScopingSessionSchema.parse(await api(`/api/sessions/${session.id}/${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expectedRevision: session.revision, ...body }) })); setSession(next); if(enterpriseMode)setCases(old=>old.map(c=>c.id===next.id?{...c,revision:next.revision}:c));setStatus(savedLabel); }
    catch (e) { setStatus('Not saved · current draft retained'); throw e; }
    finally { setBusy(false); }
  }
  async function startSeed() {
    setBusy(true); setError(''); setStatus('Saving…');
    try { const created = ScopingSessionSchema.parse(await api('/api/sessions/seed', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seedId: seed }) })); setSession(created); setLoadId(created.id); if(!enterpriseMode)localStorage.setItem('scoping-session-id', created.id); setStatus(savedLabel); if(enterpriseMode)void refreshCases(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to start seed.'); setStatus('Not saved'); }
    finally { setBusy(false); }
  }
  async function load(id: string) {
    setBusy(true); setError(''); setStatus('Loading…');
    try { if(enterpriseMode){setCaseRole(null);setSession(null);} const loaded = ScopingSessionSchema.parse(await api(`/api/sessions/${encodeURIComponent(id)}`)); setSession(loaded); setLoadId(id); setStatus(savedLabel); if(!enterpriseMode)localStorage.setItem('scoping-session-id', id); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to load session.'); setStatus('Load failed'); }
    finally { setBusy(false); }
  }
  async function deleteSession() {
    if (!session || (enterpriseMode&&caseRole!=='owner') || !window.confirm('Delete this case, including its previous snapshot? Exported files are not removed.')) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/sessions/${session.id}`, {method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({expectedRevision:session.revision})});
      if (!response.ok) throw Error('Case was not deleted. Reload and retry.');
      localStorage.removeItem('scoping-session-id'); setSession(null); setLoadId(''); setStatus(privateMode ? 'Deleted on server' : 'Deleted locally');if(enterpriseMode)void refreshCases();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); } finally { setBusy(false); }
  }
  async function checkHealth(){
    try{
      const response=await fetch('/api/health');
      if(response.status===401){
        // Only enterprise has an unauthenticated app shell; private Basic auth
        // runs at the server boundary before the HTML is delivered.
        setNeedsLogin(true);setServer('Sign in required');return;
      }
      if(!response.ok)throw Error('Server unavailable');
      const health=await response.json() as {deployment:'local'|'private'|'enterprise'};
      setDeployment(health.deployment);setNeedsLogin(false);
      if(health.deployment!=='local')setMode('PILOT');
      if(health.deployment==='enterprise'){
        const me=await api('/api/auth/me') as {username:string};
        setUsername(me.username);await refreshCases();
      }
      setServer('Server online');
    }catch{setServer('Server unavailable');}
  }
  useEffect(()=>{void checkHealth();},[]);
  useEffect(()=>{if(!enterpriseMode)return;const expired=()=>window.location.reload();window.addEventListener('deal-auth-expired',expired);return()=>window.removeEventListener('deal-auth-expired',expired);},[enterpriseMode]);
  useEffect(() => { if (deployment&&deployment!=='enterprise') { const id = localStorage.getItem('scoping-session-id'); if (id) void load(id); } }, [deployment]);
  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setStatus('Saving…');
    try { const created = ScopingSessionSchema.parse(await api('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customerName: customer, opportunityName: opportunity, providerMode: privateMode ? 'PILOT' : mode }) })); setSession(created); setLoadId(created.id); if(!enterpriseMode)localStorage.setItem('scoping-session-id', created.id); setStatus(savedLabel); if(enterpriseMode)void refreshCases(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to create session.'); setStatus('Not saved'); }
    finally { setBusy(false); }
  }
  if(needsLogin)return <EnterpriseLogin onLogin={()=>void checkHealth()}/>;
  return <div className="app">
    <header><div><p className="eyebrow">REVIEWED SCOPE · CONNECTED DELIVERABLES · MARKDOWN EXPORT</p><h1>AI Deal Scoping Assistant</h1></div><span className="badge">{enterpriseMode?'ENTERPRISE':privateMode ? 'PRIVATE' : session?.providerMode ?? 'MOCK'}</span></header>
    <p className="mock-note">{privateMode || session?.providerMode === 'PILOT' ? 'Sanitized customer input only. Local structured intake or configured local model; downstream AWS reference templates, not binding design or quotations.' : 'MOCK uses seeded responses. Review, edits, impact, estimation, quality and export are real application logic. Unrecorded analysis is not fabricated.'}</p><div className="context"><strong>{session?.context.opportunityName ?? 'Understand the customer need'}</strong><span role="status">{server} · {status}</span></div>
    {enterpriseMode&&<EnterpriseWorkspace username={username} cases={cases} busy={busy} onLoad={id=>void load(id)} onRefresh={()=>void refreshCases()} onLogout={()=>void signOut()}/>}
    <div className="workspace"><nav aria-label="Workspace areas">{areas.map((name, i) => <button key={name} aria-current={area === name ? 'page' : undefined} onClick={() => setArea(name)}><span aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>{name}</button>)}</nav>
    <main><p className="eyebrow">WORKSPACE</p><h2>{area}</h2>{error && <p role="alert" className="error">{error}</p>}
    {enterpriseMode&&session&&<CaseAccess key={session.id} id={session.id} revision={session.revision} onRole={setCaseRole}/>}
    {area === 'Requirements' ? <>
      <p>Build a traceable scope from customer input. Review the evidence, keep uncertainty visible, then approve the current scope.</p>
      {deployment === 'local' && <section className="panel seed-panel"><div><label>Seed scenario<select value={seed} onChange={e => setSeed(e.target.value)}>{seeds.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label><p className="muted">Each seed starts a new session. Existing sessions stay saved.</p></div><button disabled={busy || !seeds.length} onClick={() => void startSeed()}>Start seed session</button></section>}
      <div className="forms"><form onSubmit={create}><h3>New session</h3><p className="muted">For pilot cases enter aliases such as Company A and Project P01, never actual client names.</p>{!privateMode && <label>Session mode<select value={mode} onChange={e => setMode(e.target.value as typeof mode)}><option value="PILOT">Pilot · sanitized case</option><option value="MOCK">Demo · recorded fixtures</option></select></label>}<label>Customer name<input required maxLength={200} value={customer} onChange={e => setCustomer(e.target.value)} /></label><label>Opportunity name<input required maxLength={200} value={opportunity} onChange={e => setOpportunity(e.target.value)} /></label><button className="primary" disabled={busy || !deployment}>Create session</button></form>
      <form onSubmit={e => { e.preventDefault(); void load(loadId); }}><h3>{privateMode ? 'Load case' : 'Load local session'}</h3><label>Session ID<input required value={loadId} onChange={e => setLoadId(e.target.value)} /></label><button disabled={busy || !deployment}>Load session</button><p className="muted">{enterpriseMode?'Your assigned cases appear above.':'The last loaded session opens again when you return.'}</p></form></div>
      {session && <><Requirements key={session.id} session={session} mutate={mutate} busy={busy} scope={scope} authenticatedReviewer={enterpriseMode?username:undefined} /><details className="metadata"><summary>Session metadata</summary>{(!enterpriseMode||caseRole==='owner')&&<button disabled={busy} onClick={() => void deleteSession()}>{enterpriseMode?'Delete case':'Delete local session'}</button>}<dl><dt>Customer</dt><dd>{session.context.customerName}</dd><dt>Opportunity</dt><dd>{session.context.opportunityName}</dd><dt>Session ID</dt><dd>{session.id}</dd><dt>Revision / schema</dt><dd>{session.revision} / {session.schemaVersion}</dd></dl></details></>}
    </> : session && area === 'Quality / Final Package' ? <Quality session={session} mutate={mutate} busy={busy} scope={scope} /> : session && area !== 'Quality / Final Package' ? <>{area === 'Estimate' && <Estimate session={session} mutate={mutate} busy={busy} scope={scope} />}<Deliverables key={area} area={area} session={session} mutate={mutate} busy={busy} scope={scope} /></> : <section className="placeholder"><h3>Start a session</h3><p>Load a seed or local session to review connected deliverables.</p></section>}
    {session?.lastImpact && area !== 'Quality / Final Package' && <section className="panel"><p>Change impact is available for revision {session.lastImpact.evaluatedRevision}. Unaffected reviewed content is preserved.</p><button onClick={() => setArea('Quality / Final Package')}>Review change impact</button></section>}
    <footer><strong>Next action</strong><p>{!session ? privateMode ? 'Create a case or load an existing session ID.' : 'Start a seed, create a session, or load an existing session ID.' : session.gate?.evaluatedRevision === session.revision ? 'Review Quality / Final Package, acknowledge unresolved warnings when permitted, then download Markdown.' : Object.values(session.artifactSections).some(a => a.payload.kind === 'EstimateSummary') ? 'Review coverage and change impact; update stale content, then run the quality gate.' : scope?.eligibility.eligible ? 'Generate and accept PRD, architecture, strategies and delivery; then prepare and review the estimate.' : 'Save customer input, analyze, and review each requirement, assumption and question.'}</p></footer>
    </main></div></div>;
}
createRoot(document.getElementById('root')!).render(<App />);

