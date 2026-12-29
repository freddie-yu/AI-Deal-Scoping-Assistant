import { z } from 'zod';
import { ids,text,SourceAnchorSchema } from './primitives.js';
export const SourceConflictSchema=z.object({
 id:z.string().regex(/^CF_\d{2,}$/),topic:text.max(300),claims:z.array(SourceAnchorSchema).min(2).max(8),
 origin:z.enum(['MODEL_PROPOSED','HUMAN_REPORTED']),
 decision:z.object({selectedIndex:z.number().int().nonnegative(),requirementId:ids.Requirement,reviewer:text.max(120),rationale:text.max(2000),decidedAt:z.iso.datetime(),excludedRequirementIds:z.array(ids.Requirement),resolvedQuestionIds:z.array(ids.Question).optional()}).strict().optional(),
  dismissal:z.object({reviewer:text.max(120),rationale:text.max(2000),decidedAt:z.iso.datetime()}).strict().optional(),
}).strict().refine(c=>!(c.decision&&c.dismissal),'Conflict cannot have both dispositions');
const SourceReviewSchema=z.object({reviewer:text.max(120),note:text.max(2000),reviewedAt:z.iso.datetime()}).strict();
export const SourceReconciliationSchema=z.object({
 runId:ids.GenerationRun,sourceFingerprint:text,sourceIds:z.array(ids.SourceDocument).min(2),
 conflicts:z.array(SourceConflictSchema),review:SourceReviewSchema.optional(),reviewHistory:z.array(SourceReviewSchema).optional()
}).strict();
export type SourceConflict=z.infer<typeof SourceConflictSchema>;
export type SourceReconciliation=z.infer<typeof SourceReconciliationSchema>;
