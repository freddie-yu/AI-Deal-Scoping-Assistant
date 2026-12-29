import type { ScopingSession } from '../domain/index.js';
import { sourceHash, validateAnchor } from '../ingestion/sources.js';
import { validateScopeRecord } from '../application/scope-edits.js';
import { ValidationError } from '../application/errors.js';

export function validateScopeIntegrity(s: ScopingSession) {
  if(new Set(s.activeSourceIds).size!==s.activeSourceIds.length)throw new ValidationError('Active source IDs must be unique.');
  for(const row of s.sourceReconciliations??[]){
    const fingerprint=sourceHash(JSON.stringify([...row.sourceIds].sort().map(id=>[id,s.documents[id]?.hash])));
    if(new Set(row.sourceIds).size!==row.sourceIds.length||row.sourceFingerprint!==fingerprint)throw new ValidationError('Captured source set fingerprint mismatch.');
    if(s.generationRuns[row.runId]?.operation!=='analyze'||row.sourceIds.some(id=>!s.documents[id]))throw new ValidationError('Reconciliation must reference recorded source versions and analysis.');
    for(const conflict of row.conflicts){
      for(const anchor of conflict.claims){validateAnchor(s,anchor);if(!row.sourceIds.includes(anchor.documentId))throw new ValidationError('Reconciliation claim outside captured sources.');}
      if(new Set(conflict.claims.map(a=>a.documentId)).size<2)throw new ValidationError('Conflict must cite distinct documents.');
      if(conflict.decision&&(!conflict.claims[conflict.decision.selectedIndex]||!s.requirements[conflict.decision.requirementId]||conflict.decision.excludedRequirementIds.some(id=>!s.requirements[id])||conflict.decision.resolvedQuestionIds?.some(id=>!s.questions[id])))throw new ValidationError('Reconciliation decision references missing evidence or scope.');
    }
  }
  for (const doc of Object.values(s.documents)) {
    if (doc.hash !== sourceHash(doc.text)) throw new ValidationError('Source hash does not match the exact original text.', [`documents.${doc.id}.hash`]);
    let position = 0;
    doc.sectionIds.forEach((id, ordinal) => {
      const section = s.sourceSections[id];
      if (!section || section.documentId !== doc.id || section.ordinal !== ordinal || section.start !== position || section.end > doc.text.length || section.end <= section.start) throw new ValidationError('Source sections must cover the exact input in order.', [`sourceSections.${id}`]);
      position = section.end;
    });
    if (position !== doc.text.length || (doc.supersedesId && !s.documents[doc.supersedesId])) throw new ValidationError('Source version or section coverage is invalid.', [`documents.${doc.id}`]);
  }
  for (const section of Object.values(s.sourceSections)) if (!s.documents[section.documentId]?.sectionIds.includes(section.id)) throw new ValidationError('Orphan source section.', [`sourceSections.${section.id}`]);
  for (const kind of ['requirements', 'assumptions', 'questions'] as const) for (const r of Object.values(s[kind])) validateScopeRecord(s, kind, r);
  for (const section of Object.values(s.artifactSections)) if (section.payload.kind === 'Narrative') for (const paragraph of section.payload.paragraphs) paragraph.anchors.forEach(a => validateAnchor(s, a));
  for (const collection of ['documents', 'sourceSections', 'requirements', 'assumptions', 'questions', 'artifacts', 'artifactSections', 'generationRuns'] as const) for (const id of Object.keys(s[collection])) {
    const [prefix, suffix] = id.split('_'); const counter = s.idCounters[prefix as keyof typeof s.idCounters];
    if (counter === undefined || Number(suffix) > counter) throw new ValidationError('ID counters cannot reuse an existing identity.', [`idCounters.${prefix}`]);
  }
}
export function validateImmutableSources(previous: ScopingSession, next: ScopingSession) {
  for(const [i,row] of (previous.sourceReconciliations??[]).entries()){
    const n=next.sourceReconciliations?.[i];
    if(!n||n.runId!==row.runId||n.sourceFingerprint!==row.sourceFingerprint||JSON.stringify(n.sourceIds)!==JSON.stringify(row.sourceIds))throw new ValidationError('Reconciliation history cannot be removed.');
    if(row.reviewHistory?.some((v,i)=>JSON.stringify(v)!==JSON.stringify(n.reviewHistory?.[i])))throw new ValidationError('Source review history is immutable.');
    for(const [j,c] of row.conflicts.entries()){
      const nc=n.conflicts[j];
      if(!nc||nc.id!==c.id||nc.topic!==c.topic||nc.origin!==c.origin||JSON.stringify(nc.claims)!==JSON.stringify(c.claims)||(c.decision&&JSON.stringify(nc.decision)!==JSON.stringify(c.decision))||(c.dismissal&&JSON.stringify(nc.dismissal)!==JSON.stringify(c.dismissal)))throw new ValidationError('Recorded conflict evidence and decisions are immutable.');
    }
    if(i<(previous.sourceReconciliations?.length??0)-1&&JSON.stringify(n)!==JSON.stringify(row))throw new ValidationError('Historical reconciliations cannot change.');
  }
  for (const collection of ['documents', 'sourceSections'] as const) for (const [id, value] of Object.entries(previous[collection])) if (JSON.stringify(next[collection][id]) !== JSON.stringify(value)) throw new ValidationError('Stored source evidence is immutable. Save a new source version.', [`${collection}.${id}`]);
  for (const prefix of Object.keys(previous.idCounters) as (keyof ScopingSession['idCounters'])[]) if (next.idCounters[prefix] < previous.idCounters[prefix]) throw new ValidationError('ID counters cannot decrease.', [`idCounters.${prefix}`]);
}
