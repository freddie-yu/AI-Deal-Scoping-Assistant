import { z } from 'zod';
import { AnalysisProposalSchema, type AnalysisProposal } from '../domain/analysis.js';
import { ProviderError } from '../application/errors.js';
import type { ProviderRequest, ProviderResult } from './provider.js';
import { analysisPrompt } from './analysis-prompt.js';
import { boundedRequest, readProviderResponse } from './bounded-provider.js';

// Explicit local-only intake; no customer text is sent to an external API.
export async function pilotAnalyze(request: ProviderRequest): Promise<ProviderResult> {
  const d = request.context.documents[request.context.activeSourceIds[0] ?? ''];
  if (!d) throw new ProviderError('Save a sanitized source first.');
  const sections = d.sectionIds.map(id => ({ id, text: d.text.slice(request.context.sourceSections[id]!.start, request.context.sourceSections[id]!.end).trim() })).filter(s => s.text);
  const model = process.env.PILOT_LOCAL_MODEL?.trim();
  if (model) {
    // Fixed loopback Ollama endpoint. No user-controlled URL, credentials, or remote fallback.
    const schema = z.toJSONSchema(AnalysisProposalSchema);
    const prompt = analysisPrompt(d.id);
    try {
      const response = await boundedRequest(async signal => readProviderResponse(await fetch('http://127.0.0.1:11434/api/chat', { method:'POST', redirect:'error', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ model, stream:false, format:schema, messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify(sections)}], options:{temperature:0} }), signal })), {budgetMs:120000,attempts:[]});
      if (response.status < 200 || response.status >= 300) throw Error('Local model request failed after bounded retry');
      const body = response.body as {message?:{content?:string}};
      const output:unknown = JSON.parse(body.message?.content ?? '');
      return {output,metadata:{provider:'Local Ollama',mode:'LIVE',model}};
    } catch { throw new ProviderError('Local model unavailable, busy, timed out or did not return JSON. The current draft is retained. Check Ollama and retry, or unset PILOT_LOCAL_MODEL to use structured intake. No remote fallback.'); }
  }
  const requirements: AnalysisProposal['requirements'] = [];
  const questions: AnalysisProposal['questions'] = [];
  const assumptions: AnalysisProposal['assumptions'] = [];
  for (const section of sections) {
    if (/^#/.test(section.text)) continue;
    const match = /^(BR|FR|NFR|INT|DATA|SEC|Q|ASM)\s*\|\s*(HIGH|MEDIUM|LOW)\s*\|\s*(.+)$/u.exec(section.text);
    if (!match) throw new ProviderError('Structured pilot intake requires one tagged statement per non-heading line: TYPE | PRIORITY | statement (BR/FR/NFR/INT/DATA/SEC/Q/ASM). Untagged lines are not silently ignored.');
    const [, type, priority, statement] = match;
    const source = {documentId:d.id,sectionId:section.id,excerpt:statement!,relation:'CONTEXT' as const};
    const p = priority as 'HIGH'|'MEDIUM'|'LOW';
    if (type === 'Q') questions.push({question:statement!,criticality:p,subject:'delivery',basis:'Explicit unresolved question in pilot intake',sources:[source],requirementRefs:[],assumptionRefs:[]});
    else if (type === 'ASM') assumptions.push({statement:statement!,basis:'Explicit planning assumption in pilot intake; not customer-confirmed',sources:[source],requirementRefs:[],validation:'UNVALIDATED'});
    else requirements.push({type:type as 'BR'|'FR'|'NFR'|'INT'|'DATA'|'SEC',description:statement!,priority:p,origin:'CUSTOMER_STATED',basis:'Human-tagged exact sanitized source line; reviewer must verify attribution.',evidence:[{...source,relation:'DIRECT'}],dependencyRefs:[],assumptionRefs:[],questionRefs:[]});
  }
  if (!requirements.length) throw new ProviderError('Enter at least one tagged requirement.');
  return {output:{kind:'Analysis',requirements,assumptions,questions,context:[]},metadata:{provider:'Structured pilot intake',mode:'DETERMINISTIC'}};
}
