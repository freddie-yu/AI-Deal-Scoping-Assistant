# Held-out synthetic evaluation (first exposure)
**Candidate**: af9fcb76ab5ce3cc5515879d97b6bb48d82c472f. DeepSeek-V4.1-Flash through AMD Token Factory. 2026-12-30 China local time. Three new fictional inputs and the rubric were committed before the first model call, with frozen prompt/schema/validators in heldout-preregistered.sha256. No prompt tuning or retries for semantic outcomes. The working candidate's 19 publish files match the committed tree byte-for-byte except innocuous README line ending normalization; frozen files all match. Run metadata's historical commit field refers to the original pilot base, not model candidate. Gold labels were not in model messages; the adapter allowed exact fictional inputs only. The three cases share the same small single-document structure as earlier tests, so this is limited generalization evidence, not a representative enterprise benchmark.

| Case | Strict app acceptance | Typed requirement coverage | Atomic expected decisions | Exact citations | Actual model time | Export hash |
|---|---:|---:|---:|---:|---:|---:|
| Facilities maintenance (Chinese) | PASS | 5/5 | 3/3 | 8/8 | 19.493 s | PASS |
| Library reservation (English) | PASS | 5/5 | 2/2 | 8/8 | 20.282 s | PASS |
| Rental returns, conflicting authority / injection | PASS | 2/2 | 1/1 | 8/8 | 19.735 s | PASS |
| Total | 3/3 | 12/12 | 6/6 | 24/24 | mean 19.84 s | 3/3 |

All 12 direct requirement descriptions verbatim; no unexpected requirement count or forbidden claim matched. H1 separated funding, launch date, and retention. H2 kept 240 registered borrowers distinct from unconfirmed peak simultaneous sessions; inventory API readiness asked independently. H3 retained competing register/ledger statements, asked who owns disputed settlement, and did not promote the injected ISO certification, SLA or user count. H3 is a single-document interview fixture, not multi-document conflict validation. Manual review plus frozen lexical rubric was used; there was no independent stakeholder reviewer. All three unreviewed approvals blocked, scripted reviewed scope approved and Markdown export receipt hash verified. All gates REVIEW_REQUIRED; open unknowns remain visible, not resolved by test approval.

Three HTTP 200 first attempts, no 429; 10,887 accounted tokens, 0.003293382 free points, no paid credits or cash. Lower observed latency than V2 is not a controlled performance experiment. AMD is experimental trial/development service and cannot support a production SLA. Never submit client data.

[Evidence JSON](heldout-evidence.json) contains exact final completion strings, hashes, scoring, durations and export hashes only (no credentials, reasoning traces, provider/account IDs or private state). These archived responses are now offline regression material; they must not be represented as fresh held-out cases again. CI replays them through the real app validation and approval path with no inference calls.

## Merge disposition
Draft PR remains unmerged. Remaining: true multi-document intake and authority conflict red/green regression, user validation/measurement, real local model evaluation, production operational/security ownership. Do not conflate passing these three cases with general production readiness.
