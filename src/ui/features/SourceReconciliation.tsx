import React,{useState} from 'react';
import type { ScopingSession,SourceConflict } from '../../domain/index.js';
import type { Mutate } from '../api.js';
type Props={session:ScopingSession; mutate:Mutate;busy:boolean;authenticatedReviewer?:string};
export function SourceReconciliation({session,mutate,busy,authenticatedReviewer}:Props){
 const row=session.sourceReconciliations?.at(-1);
 const current=row&&row.sourceIds.length===session.activeSourceIds.length&&row.sourceIds.every(id=>session.activeSourceIds.includes(id))?row:undefined;
 const [topic,setTopic]=useState(''),[first,setFirst]=useState(''),[second,setSecond]=useState(''),[reviewAlias,setReviewer]=useState(''),[note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false),[error,setError]=useState('');
 const reviewer=authenticatedReviewer??reviewAlias;
 const sections=session.activeSourceIds.flatMap(id=>session.documents[id]!.sectionIds.map(sectionId=>{const section=session.sourceSections[sectionId]!;return{documentId:id,sectionId,excerpt:session.documents[id]!.text.slice(section.start,section.end).trim().replace(/^(?:BR|FR|NFR|INT|DATA|SEC|Q|ASM)\s*\|\s*(?:HIGH|MEDIUM|LOW)\s*\|\s*/,''),relation:'CONTEXT' as const}})).filter(a=>a.excerpt);
 const claim1=sections.find(a=>a.sectionId===first),claim2=sections.find(a=>a.sectionId===second);
 async function act(path:string,body:object){setError('');try{await mutate(path,body);setConfirmed(false);}catch(e){setError(e instanceof Error?e.message:'Unable to save reconciliation.');}}
 if(session.activeSourceIds.length<2)return null;
 return <section className="panel" data-testid="source-reconciliation"><h3>Cross-document reconciliation</h3>
 <p>Compare the original claims before approving scope. A model proposal is not a decision; a local reviewer must select a source and attest to review. {authenticatedReviewer?' Decisions are attributed to the signed-in account.':' Reviewer names are aliases, not authenticated identities.'}</p>
 {error&&<p role="alert" className="error">{error}</p>}
 {!current?<p>Analyze all current documents before reviewing conflicts. Prior decisions are preserved but no longer current.</p>:<>
 <p>{current.runId} · {current.conflicts.length} recorded conflicts · {current.review?'Cross-source review recorded':'Review required'}</p>
 {current.conflicts.map(c=><ConflictCard key={current.runId+'-'+c.id} conflict={c} session={session} busy={busy} act={act} authenticatedReviewer={authenticatedReviewer}/>)}
 <h4>Report a missed conflict</h4>
 <label>Conflict topic<input value={topic} maxLength={300} onChange={e=>setTopic(e.target.value)}/></label>
 <label>First source claim<select value={first} onChange={e=>setFirst(e.target.value)}><option value="">Select an exact source section</option>{sections.map(a=><option key={a.sectionId} value={a.sectionId}>{a.documentId}/{a.sectionId}: {a.excerpt}</option>)}</select></label>
 <label>Second source claim<select value={second} onChange={e=>setSecond(e.target.value)}><option value="">Select a different document</option>{sections.map(a=><option key={a.sectionId} value={a.sectionId}>{a.documentId}/{a.sectionId}: {a.excerpt}</option>)}</select></label>
 <button disabled={busy||!topic.trim()||!claim1||!claim2||claim1.documentId===claim2.documentId} onClick={()=>void act('conflicts',{topic,claims:[claim1,claim2]})}>Record source conflict</button>
 <h4>Confirm cross-source review</h4>
 {current.review&&<p>Recorded by {current.review.reviewer}: {current.review.note}</p>}
 <label>{authenticatedReviewer?'Reviewer account':'Review alias'}<input value={reviewer} readOnly={!!authenticatedReviewer} maxLength={120} onChange={e=>setReviewer(e.target.value)}/></label>
 <label>Cross-source review note<textarea value={note} maxLength={2000} onChange={e=>setNote(e.target.value)}/></label>
 <label className="check"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I compared all current documents, recorded known conflicts and reviewed the decisions.</label>
 <button disabled={busy||!confirmed||!reviewer.trim()||!note.trim()||current.conflicts.some(c=>!c.decision&&!c.dismissal)} onClick={()=>void act('sources/review',{reviewer,note,confirmed:true})}>Confirm source reconciliation</button>
 </>}
 {!!session.sourceReconciliations?.length&&<details><summary>Reconciliation history</summary>{session.sourceReconciliations.map(r=><div key={r.runId}><p>{r.runId} · {r.sourceIds.join(', ')} · {r.review?'Reviewed':'Not reviewed'}</p>{r.conflicts.map(c=><p key={c.id}>{c.id}: {c.topic} · {c.decision?c.decision.reviewer+': '+c.decision.rationale:c.dismissal?c.dismissal.reviewer+': '+c.dismissal.rationale:'Unresolved'}</p>)}</div>)}</details>}
 </section>;
}
function ConflictCard({conflict:c,session,busy,act,authenticatedReviewer}:{conflict:SourceConflict;session:ScopingSession;busy:boolean;authenticatedReviewer?:string;act:(path:string,body:object)=>Promise<void>}){
 const [selected,setSelected]=useState(-1),[reviewAlias,setReviewer]=useState(''),[rationale,setRationale]=useState(''),[requirementType,setType]=useState('DATA'),[questionIds,setQuestionIds]=useState<string[]>([]);
 const reviewer=authenticatedReviewer??reviewAlias;
 return <fieldset><legend>{c.id} · {c.topic} · {c.decision?'RESOLVED':c.dismissal?'DISMISSED':'OPEN'}</legend>
 {c.claims.map((a,i)=><div key={i}><label><input type="radio" name={c.id} checked={c.decision?c.decision.selectedIndex===i:selected===i} disabled={!!c.decision||!!c.dismissal||busy} onChange={()=>setSelected(i)}/> {session.documents[a.documentId]?.title} · {a.documentId}/{a.sectionId}</label><blockquote>{a.excerpt}</blockquote></div>)}
 {c.dismissal?<p>Human reviewed as compatible: {c.dismissal.reviewer} · {c.dismissal.rationale}</p>:c.decision?<p>Selected source → {c.decision.requirementId}; {c.decision.reviewer} · {c.decision.rationale}. Excluded competing requirements: {c.decision.excludedRequirementIds.join(', ')||'none'}</p>:<>
 <label>{authenticatedReviewer?'Adjudicator account':'Adjudicator alias'}<input value={reviewer} readOnly={!!authenticatedReviewer} maxLength={120} onChange={e=>setReviewer(e.target.value)}/></label>
 <label>Decision rationale<textarea value={rationale} maxLength={2000} onChange={e=>setRationale(e.target.value)}/></label>
 <label>Selected requirement type<select value={requirementType} onChange={e=>setType(e.target.value)}>{['BR','FR','NFR','INT','DATA','SEC'].map(t=><option key={t}>{t}</option>)}</select></label>
 {Object.values(session.questions).filter(q=>q.lifecycle==='ACTIVE'&&q.status==='OPEN'&&q.sources?.some(a=>c.claims.some(b=>a.documentId===b.documentId))).map(q=><label className="check" key={q.id}><input type="checkbox" checked={questionIds.includes(q.id)} onChange={e=>setQuestionIds(old=>e.target.checked?[...old,q.id]:old.filter(x=>x!==q.id))}/> This decision answers {q.id}: {q.question}</label>)}
 <button disabled={busy||selected<0||!reviewer.trim()||!rationale.trim()} onClick={()=>void act('conflicts/'+c.id+'/resolve',{selectedIndex:selected,reviewer,rationale,requirementType,questionIds})}>Resolve {c.id} and draft selected scope</button>
 <button disabled={busy||!reviewer.trim()||!rationale.trim()} onClick={()=>void act('conflicts/'+c.id+'/dismiss',{reviewer,rationale})}>Mark {c.id} as not a conflict</button>
 </>}
 </fieldset>;
}
