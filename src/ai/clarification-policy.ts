import type { AnalysisProposal } from '../domain/analysis.js';
import { ValidationError } from '../application/errors.js';

// Conservative, bilingual check of the observed compound budget/deadline defect.
// Do not treat mentions in background/context as extra questions or infer new decisions.
const budget = /预算|经费|资金|\bbudget\b|\bfunding\b/i;
const schedule = /交付日期|交付时间|截止日期|上线日期|交付期限|\bdeadline\b|\bdelivery\s+(?:date|deadline|timeline|schedule)\b/i;
const conjunction = /(?:以及|与|和|及|、|\/|\band\b|\bplus\b|\bas well as\b)/i;
export function assertAtomicClarifications(proposal: Pick<AnalysisProposal,'questions'>): void {
  for (const [i,q] of proposal.questions.entries()) {
    const text=q.question;
    const b=budget.exec(text),s=schedule.exec(text);
    if(!b||!s)continue;
    const [start,end]=b.index<s.index?[b,s]:[s,b];
    const between=text.slice(start.index+start[0].length,end.index);
    // Fail closed for plainly joined independent decisions, not merely
    // mentioning another parameter in a conditional question.
    if (conjunction.test(between) || /[？?]/.test(between))
      throw new ValidationError('Clarification combines independent budget and delivery-date decisions. Ask these as separate questions.',[`questions.${i}.question`]);
  }
}
