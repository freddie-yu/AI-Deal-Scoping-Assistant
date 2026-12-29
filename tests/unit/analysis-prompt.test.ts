import { expect, it } from 'vitest';
import { analysisPrompt } from '../../src/ai/analysis-prompt.js';
import { AnalysisProposalSchema } from '../../src/domain/analysis.js';
it('constrains classification, exact citations, independent unknowns and conflict handling without fixture answers', () => {
 const prompt=analysisPrompt('DOC_42');
 expect(prompt).toContain('A mandatory human action is FR, not BR');
 expect(prompt).toContain('one concise actionable question per decision');
 expect(prompt).toContain('description equal to ONE exact contiguous DIRECT excerpt');
 expect(prompt).toContain('preserve both competing statements verbatim');
 expect(prompt).toContain('requirementRefs MUST contain at least one valid related requirement index');
 expect(prompt).toContain('never WORKFLOW');
 expect(prompt).toContain('DOC_42');
 expect(prompt).not.toMatch(/ERP|WMS|referral intake|120 registered/);
 const invalid={kind:'Analysis',requirements:[],assumptions:[],questions:[],context:[{topic:'WORKFLOW',text:'Invalid',origin:'CUSTOMER_STATED',sources:[],requirementRefs:[],facts:[{subject:'workflow',value:'unknown',requirementRefs:[]}]}]};
 expect(AnalysisProposalSchema.safeParse(invalid).success).toBe(false);
});
