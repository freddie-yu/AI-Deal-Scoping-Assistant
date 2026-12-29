import type { ScopingSession, SourceAnchor, SourceConflict, SourceReconciliation } from '../domain/index.js';
import type { MultiDocumentAnalysis } from '../domain/analysis.js';
import { sourceHash, anchorForQuote, validateAnchor } from '../ingestion/sources.js';
import { ValidationError } from './errors.js';

export function sourceSetFingerprint(s:ScopingSession){
 return sourceHash(JSON.stringify([...s.activeSourceIds].sort().map(id=>[id,s.documents[id]!.hash])));
}
export function currentReconciliation(s:ScopingSession):SourceReconciliation|undefined{
 const row=s.sourceReconciliations?.at(-1);
 return row?.sourceFingerprint===sourceSetFingerprint(s)?row:undefined;
}
export function validateConflictClaims(s:ScopingSession, claims:SourceAnchor[]){
 if(new Set(claims.map(a=>a.documentId)).size<2)throw new ValidationError('A source conflict requires distinct active documents.', ['claims']);
 if(new Set(claims.map(a=>a.excerpt.trim())).size<2)throw new ValidationError('Conflicting claims must differ.', ['claims']);
 for(const a of claims){
  validateAnchor(s,a);
  if(!s.activeSourceIds.includes(a.documentId))throw new ValidationError('Conflict cites an inactive source version.', ['claims']);
 }
 if(new Set(claims.map(a=>[a.documentId,a.sectionId,a.start,a.end].join(':'))).size!==claims.length)throw new ValidationError('Conflict claims must be unique.', ['claims']);
}
export function analyzeReconciliation(s:ScopingSession, proposal:MultiDocumentAnalysis, runId:string){
 const conflicts=proposal.conflicts.map((c,i):SourceConflict=>{
  const claims=c.claims.map(a=>anchorForQuote(s,a));validateConflictClaims(s,claims);
  return {id:'CF_'+String(i+1).padStart(2,'0'),topic:c.topic,claims,origin:'MODEL_PROPOSED'};
 });
 const referenced=new Set([
  ...proposal.requirements.flatMap(r=>r.evidence),...proposal.assumptions.flatMap(a=>a.sources),
  ...proposal.questions.flatMap(q=>q.sources),...proposal.context.flatMap(c=>c.sources),
  ...proposal.conflicts.flatMap(c=>c.claims)
 ].map(a=>a.documentId));
 if(s.activeSourceIds.some(id=>!referenced.has(id)))throw new ValidationError('Each active source must have an exact citation before reconciliation. Review omitted documents.', ['documents']);
 (s.sourceReconciliations??=[]).push({runId,sourceFingerprint:sourceSetFingerprint(s),sourceIds:[...s.activeSourceIds],conflicts});
}
export const overlaps=(a:SourceAnchor,b:SourceAnchor)=>a.documentId===b.documentId&&a.sectionId===b.sectionId&&a.start<b.end&&b.start<a.end;
export function conflictBlockers(s:ScopingSession):string[]{
 if(s.activeSourceIds.length<2)return [];
 const row=currentReconciliation(s);
 if(!row)return ['Analyze every current document before source reconciliation.'];
 const blockers:string[]=[];
 if(!row.review)blockers.push('Human cross-document reconciliation review is required.');
 for(const c of row.conflicts){
  if(c.dismissal)continue;
  const d=c.decision;
  if(!d){blockers.push(c.id+': resolve the documented source conflict.');continue;}
  const selected=c.claims[d.selectedIndex],r=s.requirements[d.requirementId];
  if(!selected||!r||r.lifecycle!=='ACTIVE'||r.inclusion!=='INCLUDED'||r.description!==selected.excerpt||!r.evidence.some(a=>a.relation==='DIRECT'&&a.documentId===selected.documentId&&a.sectionId===selected.sectionId&&a.start===selected.start&&a.end===selected.end))
   blockers.push(c.id+': the adjudicated requirement is missing or changed; re-analyze and adjudicate.');
  for(const id of d.resolvedQuestionIds??[]){const q=s.questions[id];if(!q||q.lifecycle!=='ACTIVE'||q.status!=='ANSWERED'||q.answer?.text!==selected?.excerpt)blockers.push(c.id+': adjudicated question '+id+' changed; re-analyze or restore the decision.');}
  const losing=c.claims.filter((_,i)=>i!==d.selectedIndex);
  for(const x of Object.values(s.requirements))if(x.lifecycle==='ACTIVE'&&x.inclusion==='INCLUDED'&&x.evidence.some(a=>a.relation==='DIRECT'&&losing.some(b=>overlaps(a,b))))blockers.push(c.id+': opposing claim remains included in '+x.id+'.');
 }
 return blockers;
}
