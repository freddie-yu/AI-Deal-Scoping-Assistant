import { z } from 'zod';
import type { SessionRepository } from '../persistence/repository.js';
import { text, RequirementSchema, AssumptionSchema, ClarificationQuestionSchema, type ScopingSession, type Requirement, type Assumption, type ClarificationQuestion } from '../domain/index.js';
import { allocateId } from '../domain/ids.js';
import type { AIProvider } from '../ai/provider.js';
import { assertAtomicClarifications } from '../ai/clarification-policy.js';
import { pilotAnalyze } from '../ai/pilot.js';
import { MockAIProvider } from '../ai/mock.js';
import { validateProposal } from '../validation/provider.js';
import { AnalysisProposalSchema, MultiDocumentAnalysisSchema, CitationSchema } from '../domain/analysis.js';
import { validateAnalysis } from '../validation/analysis.js';
import { canonicalizeAnalysis } from './canonicalize.js';
import { scopeFingerprint, scopeReadiness, scopeStatus } from './scope-review.js';
import { activeRecord, changed, rememberEdit, validateScopeRecord, RevisionCommandSchema, RequirementEditSchema, AssumptionEditSchema, AnswerCommandSchema, type ScopeCollection } from './scope-edits.js';
import { anchorForQuote, addSource } from '../ingestion/sources.js';
import { ConflictError, ValidationError } from './errors.js';
import { currentReconciliation, analyzeReconciliation, validateConflictClaims, conflictBlockers, overlaps } from './reconciliation.js';
import { RequirementTypeSchema } from '../domain/primitives.js';
import { applyImpact } from '../impact/index.js';

export const InputCommandSchema = z.object({ expectedRevision: z.number().int().positive(), title: text.max(200), text: z.string().max(60000).refine(v => !!v.trim(), 'Enter customer requirements.'), inputKind: z.enum(['PASTED_TEXT', 'PASTED_MARKDOWN']), sanitized: z.literal(true).optional(), sourceAction:z.enum(['APPEND','REPLACE']).optional(), replaceDocumentId:z.string().regex(/^DOC_\d{2,}$/).optional() }).strict();
export function parseCommand<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new ValidationError(result.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '), result.error.issues.map(i => i.path.join('.')));
  return result.data;
}
export class ScopeCommands {
  constructor(private readonly repository: SessionRepository, private readonly provider: AIProvider = new MockAIProvider(), private readonly pilotProvider: typeof pilotAnalyze = pilotAnalyze) {}
  private async snapshot(id: string, expectedRevision: number) {
    const session = await this.repository.load(id);
    if (session.revision !== expectedRevision) throw new ConflictError();
    return session;
  }
  private async commit(session: ScopingSession, expectedRevision: number, approved = false) {
    const before = await this.snapshot(session.id, expectedRevision);
    session.revision = expectedRevision + 1; session.scopeReviewFingerprint = approved ? scopeFingerprint(session) : null;
    applyImpact(before, session);
    delete session.gate; delete session.exportReceipt;
    await this.repository.save(session, expectedRevision); return session;
  }
  async saveInput(id: string, input: unknown) {
    const { expectedRevision, sanitized, sourceAction, replaceDocumentId, ...source } = parseCommand(InputCommandSchema, input);
    const session = await this.snapshot(id, expectedRevision);
    if (session.providerMode === 'PILOT') {
      if (!sanitized) throw new ValidationError('Confirm sanitization before saving pilot source.', ['sanitized']);
      if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\bsk-[A-Za-z0-9_-]{20,}\b|\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\b1[3-9]\d{9}\b/i.test(source.title + '\n' + source.text)) throw new ValidationError('Possible email, phone or credential detected. Replace it with a placeholder before saving. This is a limited check, not full redaction.', ['text']);
    }
    if(session.providerMode!=='PILOT'&&(sourceAction==='APPEND'||replaceDocumentId))throw new ValidationError('Multiple documents are available only in PILOT.', ['sourceAction']);
    addSource(session, source,sourceAction??'REPLACE',replaceDocumentId);
    return this.commit(session, expectedRevision);
  }
  async analyze(id: string, input: unknown) {
    const { expectedRevision } = parseCommand(RevisionCommandSchema, input);
    const session = await this.snapshot(id, expectedRevision);
    const snapshot = structuredClone(session);
    const request = { operation: 'analyze', context: snapshot, schemaVersion: '1', requestedItemIds: [], fixtureVariant: 'scope' } as const;
    const result = session.providerMode === 'PILOT' ? await this.pilotProvider(request) : await this.provider.generate(request);
    if (session.providerMode === 'MOCK' && result.metadata.mode !== 'MOCK') throw new ValidationError('Only MOCK analysis is enabled.', ['providerMode']);
    const hooks=[(proposal:z.infer<typeof AnalysisProposalSchema>)=>validateAnalysis(session,proposal),(proposal:z.infer<typeof AnalysisProposalSchema>)=>{if(session.providerMode==='PILOT'&&result.metadata.mode==='LIVE')assertAtomicClarifications(proposal);}];
    if(session.activeSourceIds.length>1){
      const validated=await validateProposal(result,MultiDocumentAnalysisSchema,hooks);
      canonicalizeAnalysis(session,validated.proposal,validated.metadata);
      const run=Object.values(session.generationRuns).at(-1)!;
      analyzeReconciliation(session,validated.proposal,run.id);
    }else{
      const validated=await validateProposal(result,AnalysisProposalSchema,hooks);
      canonicalizeAnalysis(session,validated.proposal,validated.metadata);
    }
    // Repository compare-and-save rechecks the captured revision after provider work.
    return this.commit(session, expectedRevision);
  }
  async reportConflict(id:string,input:unknown){
    const {expectedRevision,topic,claims}=parseCommand(RevisionCommandSchema.extend({topic:text.max(300),claims:z.array(CitationSchema).min(2).max(8)}),input);
    const s=await this.snapshot(id,expectedRevision),row=currentReconciliation(s);
    if(!row)throw new ValidationError('Analyze current documents first.', ['documents']);
    const anchors=claims.map(a=>anchorForQuote(s,a));validateConflictClaims(s,anchors);
    if(row.conflicts.length>=50)throw new ValidationError('Conflict limit reached.', ['claims']);
    row.conflicts.push({id:'CF_'+String(row.conflicts.length+1).padStart(2,'0'),topic,claims:anchors,origin:'HUMAN_REPORTED'});
    delete row.review;return this.commit(s,expectedRevision);
  }
  async resolveConflict(id:string,conflictId:string,input:unknown){
    const {expectedRevision,selectedIndex,reviewer,rationale,requirementType,questionIds}=parseCommand(RevisionCommandSchema.extend({selectedIndex:z.number().int().nonnegative(),reviewer:text.max(120),rationale:text.max(2000),requirementType:RequirementTypeSchema,questionIds:z.array(z.string().regex(/^Q_\d{2,}$/)).optional()}),input);
    const s=await this.snapshot(id,expectedRevision),row=currentReconciliation(s),c=row?.conflicts.find(x=>x.id===conflictId);
    if(!row||!c||c.decision||c.dismissal||!c.claims[selectedIndex])throw new ValidationError('Select an unresolved conflict and current source claim.', ['conflict']);
    const selected=c.claims[selectedIndex]!;
    const losing=c.claims.filter((_,i)=>i!==selectedIndex);
    const questions=(questionIds??[]).map(qid=>activeRecord(s.questions,qid));
    if(new Set(questionIds??[]).size!==(questionIds??[]).length||questions.some(q=>q.status!=='OPEN'||!q.sources?.some(a=>c.claims.some(b=>a.documentId===b.documentId))))throw new ValidationError('Link only unique open questions grounded in these conflict documents.', ['questionIds']);
    const active=Object.values(s.requirements).filter(r=>r.lifecycle==='ACTIVE');
    const excluded:string[]=[];
    // Explicit choice excludes direct competing source claims; all original records remain.
    for(const r of active)if(r.inclusion==='INCLUDED'&&r.evidence.some(a=>a.relation==='DIRECT'&&losing.some(b=>overlaps(a,b)))){
      const before=structuredClone(r);r.inclusion='EXCLUDED';r.exclusionReason='Human source adjudication '+c.id+': '+rationale;changed(r);rememberEdit(s,'Requirement',before,r,['inclusion','exclusionReason']);excluded.push(r.id);
    }
    let canonical=active.find(r=>r.inclusion==='INCLUDED'&&r.type===requirementType&&r.description===selected.excerpt&&r.evidence.some(a=>a.relation==='DIRECT'&&a.documentId===selected.documentId&&a.sectionId===selected.sectionId&&a.start===selected.start&&a.end===selected.end));
    if(!canonical){
      const rid=allocateId(s,requirementType);
      canonical=parseCommand(RequirementSchema,{id:rid,displayId:rid,type:requirementType,description:selected.excerpt,basis:'Human selected source claim in '+c.id+': '+rationale,priority:'HIGH',origin:'CUSTOMER_STATED',evidence:[{...selected,relation:'DIRECT'}],inclusion:'INCLUDED',dependencyIds:[],assumptionIds:[],questionIds:[],revision:1,lifecycle:'ACTIVE',review:'DRAFT',lastChangedBy:'HUMAN'});
      s.requirements[rid]=canonical;s.collectionCounters.requirements++;
    }else{const before=structuredClone(canonical);canonical.basis='Human selected source claim in '+c.id+': '+rationale;changed(canonical);rememberEdit(s,'Requirement',before,canonical,['basis']);}
    for(const q of questions){
      const before=structuredClone(q);
      q.status='ANSWERED';q.answer={text:selected.excerpt,basis:'Human source adjudication '+c.id+': '+rationale,evidence:[{...selected,relation:'DIRECT'}]};
      q.related=[...q.related.filter(x=>!(x.kind==='Requirement'&&x.id===canonical!.id)),{kind:'Requirement',id:canonical.id}];changed(q);
      rememberEdit(s,'Question',before,q,['answer','status','related']);
    }
    if(questions.length)canonical.questionIds=[...new Set([...canonical.questionIds,...questions.map(q=>q.id)])];
    c.decision={selectedIndex,requirementId:canonical.id,reviewer,rationale,decidedAt:new Date().toISOString(),excludedRequirementIds:excluded,resolvedQuestionIds:questions.map(q=>q.id)};
    delete row.review;return this.commit(s,expectedRevision);
  }
  async dismissConflict(id:string,conflictId:string,input:unknown){
    const {expectedRevision,reviewer,rationale}=parseCommand(RevisionCommandSchema.extend({reviewer:text.max(120),rationale:text.max(2000)}),input);
    const s=await this.snapshot(id,expectedRevision),row=currentReconciliation(s),c=row?.conflicts.find(x=>x.id===conflictId);
    if(!row||!c||c.decision||c.dismissal)throw new ValidationError('Select an unresolved conflict in current analysis.', ['conflict']);
    c.dismissal={reviewer,rationale,decidedAt:new Date().toISOString()};delete row.review;
    return this.commit(s,expectedRevision);
  }
  async reviewSources(id:string,input:unknown){
    const {expectedRevision,reviewer,note,confirmed}=parseCommand(RevisionCommandSchema.extend({reviewer:text.max(120),note:text.max(2000),confirmed:z.literal(true)}),input);
    const s=await this.snapshot(id,expectedRevision),row=currentReconciliation(s);
    if(!row)throw new ValidationError('Analyze current documents first.', ['documents']);
    // A review is a human attestation, not an assertion that AI finds every conflict.
    row.review={reviewer,note,reviewedAt:new Date().toISOString()};
    (row.reviewHistory??=[]).push(row.review);
    const blockers=conflictBlockers(s);if(blockers.length)throw new ValidationError(blockers.join(' '),['conflicts']);
    return this.commit(s,expectedRevision);
  }
  async readScope(id: string) {
    const session = await this.repository.load(id);
    return { ...scopeStatus(session), sessionId: session.id, revision: session.revision };
  }
  async editRequirement(id: string, requirementId: string, input: unknown) {
    const { expectedRevision, patch } = parseCommand(RequirementEditSchema, input);
    const session = await this.snapshot(id, expectedRevision); const old = activeRecord(session.requirements, requirementId); const before = structuredClone(old);
    const next = { ...old, ...patch };
    if (next.origin === 'CUSTOMER_STATED' && old.origin !== 'CUSTOMER_STATED' && (Object.keys(next.measures ?? {}).length > 0 || next.technologyConstraints?.length)) throw new ValidationError('Structured inferred/assumed facts cannot be relabeled as customer-stated. Re-analyze customer evidence to create directly supported structured facts.', ['origin']);
    if (next.origin === 'CUSTOMER_STATED' && ['measures', 'technologyConstraints'].some(field => field in patch && JSON.stringify(patch[field as keyof typeof patch]) !== JSON.stringify(old[field as 'measures' | 'technologyConstraints']))) throw new ValidationError('Changed structured facts require explicit AI_INFERRED or ASSUMED provenance and a basis. Re-analyze new customer evidence for new customer-stated facts.', ['origin', 'measures', 'technologyConstraints']);
    if (next.origin !== 'CUSTOMER_STATED' && !patch.evidence) next.evidence = old.evidence.map(a => ({ ...a, relation: 'CONTEXT' }));
    if (next.type !== old.type) { next.id = allocateId(session, next.type); next.displayId = next.id; next.supersedesId = old.id; next.revision = 0; }
    changed(next); validateScopeRecord(session, 'requirements', next);
    session.requirements[next.id] = parseCommand(RequirementSchema, next);
    if (next.id !== old.id) {
      old.lifecycle = 'RETIRED'; changed(old); session.collectionCounters.requirements++;
      // Dependencies are deliberately left visible against the retired record until edited/reviewed.
    }
    rememberEdit(session, 'Requirement', before, next, Object.keys(patch));
    return this.commit(session, expectedRevision);
  }
  async editAssumption(id: string, assumptionId: string, input: unknown) {
    const { expectedRevision, patch } = parseCommand(AssumptionEditSchema, input);
    const session = await this.snapshot(id, expectedRevision); const old = activeRecord(session.assumptions, assumptionId); const before = structuredClone(old);
    const next = { ...old, ...patch }; changed(next);
    // A changed claim cannot inherit confirmation of a different claim.
    const claimChanged = next.statement !== old.statement || JSON.stringify(next.value) !== JSON.stringify(old.value);
    if (claimChanged && next.validation === 'CONFIRMED' && patch.confirmation && JSON.stringify(patch.confirmation) === JSON.stringify(old.confirmation)) throw new ValidationError('A changed assumption requires a new confirmation note/evidence or explicit provisional/unvalidated status.', ['confirmation']);
    if (claimChanged && !patch.confirmation) { delete next.confirmation; next.validation = patch.validation ?? (old.validation === 'CONFIRMED' ? 'UNVALIDATED' : old.validation); }
    if (next.validation !== 'CONFIRMED') delete next.confirmation;
    validateScopeRecord(session, 'assumptions', next); session.assumptions[assumptionId] = parseCommand(AssumptionSchema, next);
    if (next.statement !== old.statement || next.basis !== old.basis || JSON.stringify(next.value) !== JSON.stringify(old.value)) for (const r of Object.values(session.requirements)) if (r.lifecycle === 'ACTIVE' && r.assumptionIds.includes(assumptionId)) r.review = 'DRAFT';
    rememberEdit(session, 'Assumption', before, next, Object.keys(patch)); return this.commit(session, expectedRevision);
  }
  async changeExpectedUsers(id: string, requirementId: string, input: unknown) {
    const { expectedRevision, value, basis } = parseCommand(RevisionCommandSchema.extend({ value: z.number().int().positive().max(1000000000), basis: text }), input);
    const s = await this.snapshot(id, expectedRevision); const r = activeRecord(s.requirements, requirementId);
    const measure = r.measures?.expectedUsers;
    if (measure?.state !== 'KNOWN') throw new ValidationError('Select a requirement with a recorded expected-user measure.', ['measures.expectedUsers']);
    if (measure.value.value === value) throw new ValidationError('Supply a changed expected-user target.', ['value']);
    const before = structuredClone(r); const assumptionId = allocateId(s, 'ASM');
    const evidence = r.evidence.map(a => ({ ...a, relation: 'CONTEXT' as const }));
    s.assumptions[assumptionId] = parseCommand(AssumptionSchema, { id: assumptionId, statement: `Planning target: ${value.toLocaleString('en-US')} registered users.`, basis, sources: evidence, contextRefs: [{ kind: 'Requirement', id: r.id }], validation: 'PROVISIONAL', value: { kind: 'NUMBER', value, unit: measure.value.unit }, revision: 1, lifecycle: 'ACTIVE', review: 'DRAFT', lastChangedBy: 'HUMAN' });
    s.collectionCounters.assumptions++;
    r.measures = { ...r.measures, expectedUsers: { state: 'KNOWN', value: { value, unit: measure.value.unit } } };
    r.description = `Support ${value.toLocaleString('en-US')} registered users.`; r.origin = 'ASSUMED'; r.basis = basis; r.evidence = evidence; r.assumptionIds = [...r.assumptionIds, assumptionId]; changed(r);
    validateScopeRecord(s, 'requirements', r); rememberEdit(s, 'Requirement', before, r, ['description', 'measures', 'origin', 'basis', 'evidence', 'assumptionIds']);
    return this.commit(s, expectedRevision);
  }
  async answerQuestion(id: string, questionId: string, input: unknown) {
    const { expectedRevision, answer } = parseCommand(AnswerCommandSchema, input);
    const session = await this.snapshot(id, expectedRevision); const old = activeRecord(session.questions, questionId); const before = structuredClone(old);
    const next = { ...old, answer, status: 'ANSWERED' as const }; changed(next); validateScopeRecord(session, 'questions', next);
    session.questions[questionId] = parseCommand(ClarificationQuestionSchema, next); rememberEdit(session, 'Question', before, next, ['answer', 'status']);
    return this.commit(session, expectedRevision);
  }
  async review(id: string, collection: ScopeCollection, entityId: string, input: unknown) {
    const { expectedRevision } = parseCommand(RevisionCommandSchema, input);
    const session = await this.snapshot(id, expectedRevision);
    const record = activeRecord<Requirement | Assumption | ClarificationQuestion>(session[collection], entityId); validateScopeRecord(session, collection, record);
    if ('validation' in record && record.validation === 'UNVALIDATED') throw new ValidationError('Accept the assumption as PROVISIONAL or supply confirmation before review.', ['validation']);
    record.review = 'REVIEWED'; record.reviewedRevision = record.revision; record.reviewedAt = new Date().toISOString(); record.lastChangedBy = 'HUMAN';
    session.pendingChanges = session.pendingChanges?.filter(c => !c.changes.some(change => 'id' in change.node && change.node.id === entityId));
    return this.commit(session, expectedRevision);
  }
  async approve(id: string, input: unknown) {
    const { expectedRevision } = parseCommand(RevisionCommandSchema, input); const session = await this.snapshot(id, expectedRevision);
    const { blockers } = scopeReadiness(session);
    if (blockers.length) throw new ValidationError(blockers.join(' '), ['scope']);
    return this.commit(session, expectedRevision, true);
  }
}
