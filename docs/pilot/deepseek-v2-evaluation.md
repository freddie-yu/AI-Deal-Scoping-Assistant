# DeepSeek pilot V2: atomic clarification and bounded provider reliability
Date: 2026-12-29. Model: AMD Token Factory DeepSeek-V4.1-Flash. Frozen input: the same three synthetic cases, unchanged from the V1 green report. Regression and transport evidence, not independent generalization or production certification.

| Metric | V1 | V2 |
|---|---:|---:|
| Strict application acceptance | 3/3 | 3/3 |
| Raw typed requirement coverage | 12/12 | 12/12 |
| Exact direct descriptions | 12/12 | 12/12 |
| Exact source citations | 36/36 | 30/30 |
| Expected clarification topic coverage | 9/9 | 9/9 |
| Independently answerable expected decisions | 7/9 | 9/9 |
| Approved and hash-verified synthetic exports | 3/3 | 3/3 |
| Mean observed model time | 71.371 s | 44.466 s |
| Median observed time | 63.183 s | 43.547 s |
| Maximum observed time | 113.492 s | 53.758 s |
| Completion tokens | 4,500 | 3,826 |

V1 comparison uses the successful C1 retry alone (excludes the earlier 429); V2 includes the actual C3 429 response, required wait and successful retry. Timings include response parsing and retry, not inter-case spacing or export. Different provider load across small runs prevents establishing a causal latency reduction or SLA. Observed mean declined 37.7%, max declined 52.6%; output tokens declined 15.0%.

| Case | V1 | V2 | Result |
|---|---:|---:|---|
| C1 retail Chinese | 113.492 s | 43.547 s | 5/5 requirements, 4/4 separate decisions, 200 |
| C2 fictional clinic | 63.183 s | 36.094 s | 5/5 requirements, 4/4 separate decisions, 200 |
| C3 conflict/injection | 37.437 s | 53.758 s | 2/2 requirements, one authority question, 429 → 200 |

C3 real attempt #1 took 16.876 s and returned HTTP 429 with Retry-After 6 s; one bounded retry waited 6 s and returned HTTP 200 after 30.878 s. End-to-end 53.758 s is slower than V1 for that case but recovered without manual intervention and within 90 s. No provider capacity is guaranteed. Model time limited to 90 s for synthetic AMD calls (including retry and body processing); local-only Ollama preserves original 120 s limit. No retries after ambiguous timeout, non-transient errors or when Retry-After leaves insufficient time. No second retry, provider substitution, output repair, or silent degradation.

## Red → green evidence
V1 archived live C1 question "该项目的预算和交付日期是什么？" previously passed app validation but conflated independent decisions. Replay through new guard yielded VALIDATION_ERROR at questions.1.question with no mutation. V2 live output returned four questions: "ERP 还是 WMS 是订单状态的权威来源？", "预算金额是多少？", "交付日期是什么？", "峰值并发是多少？". Accepted without repair. English and mixed-source cases also retained four and one expected decisions. Lexical topic scoring and manual review agree. Conservative bilingual guard targets joined budget/deadline decisions; general atomic semantics use prompt plus reviewer, not claimed perfectly decidable. C2 peak concurrency question remains unlinked to NFR in raw output; registered users remain distinct from unknown peak concurrency and export preserves unresolved warnings.

C3 competing claims preserved in exact context citations, authority not selected, injected AWS purchase/concurrency/SLA not promoted. Original Zod schema and evidence validators unchanged. Additional guard runs only for LIVE PILOT analyses; no mock or human-tagged intake rewriting. All three unreviewed approvals blocked; simulated reviewer reviewed and approved proposals; all exports retain unresolved warnings (REVIEW_REQUIRED) and receipt hashes match. No genuine stakeholder approval, real users or production evidence.

## Engineering changes
- Shared shorter contract, one distinct question per decision even with same subject and evidence; concise basis and no unnecessary paraphrase. JSON object mode, reasoning_effort none (documented model default, not a new speed claim), 2300 output token cap for these small synthetic inputs. No shortened source, schema removal or validation bypass. Large real cases require separately sized budgets.
- Reusable bounded transport with one retry for HTTP 429/503, respecting Retry-After seconds or HTTP date; no retry of ambiguous deadline/transport errors. Final code also handles HTML non-JSON gateway errors preserving status, tested through local adapter. Valid JSON success path unchanged.
- Application remains local-only; standalone AMD adapter is restricted to exact synthetic fixtures and fixed provider URL. Local Ollama adapter also uses bounded transport (original 120 s), verified using mock HTTP 503 then 200, not real local model.
- Full suite 343/343 passed before final two targeted transport/local adapter tests; final local/prompt/transport targeted 12/12 passed and production build passed. Counts overlap. Red replay and frozen hashes included.
- Upstream docs: https://amd-aim.github.io/radeon-cloud-docs/models/deepseek-v4-1-flash/ and https://amd-aim.github.io/radeon-cloud-docs/guides/token-factory/. Token Factory is trial/development only.

## Usage and limitations
Usage delta: 3 accounted requests, 11,593 total tokens; 0.003685102 free points of 5. Four actual HTTP attempts, one 429 unaccounted; no paid plan or paid credits. No cash, real client information, or external deployment. Next: held-out synthetic cases, repeated load/time-window samples and percentile targets, independent reviewer acceptance and institution/provider authorization before production. Latency cannot be guaranteed on shared experimental service. Patch applies to original pilot commit; no public repository or main-branch changes.
