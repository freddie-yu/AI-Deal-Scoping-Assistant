# Production readiness: private release candidate

Audit date: 2026-12-30. Baseline: master `85fecf0`. This is a code-level private deployment candidate, not a live customer production release.

## Priority and resolution

| Priority | Baseline gap | Candidate change and evidence |
|---|---|---|
| P0 | Loopback-only app, no authentication | Explicit private HTTPS profile with generated operator credential, TLS, exact host/Origin, no-store, frame/content security headers; no anonymous API or demo creation. Local mode stays loopback-only. |
| P0 | File persistence could be shared by several processes | Dedicated owner-only directory, exclusive process lock, separate private marker, file flush and POSIX directory fsync; refuses local-mode access to private data. |
| P0 | Previous snapshot is not a backup | Stopped-service backup/restore CLI with schema and integrity checks, SHA-256 manifest, no overwrite; restore into separate directory. Operator must supply encrypted off-host destination. |
| P0 | Production packages flagged by npm audit | 7 advisories (4 high, 1 moderate, 2 low) → 0 reported by `npm audit --omit=dev` on the updated lockfile with a clean installation. Updated Zod, Mermaid and transitives including body-parser and qs. New CI dependency-audit gate. This is a point-in-time advisory scan, not penetration testing. |
| P0 | Trial model endpoint cannot be a production dependency | No remote provider path; optional loopback Ollama or structured offline intake. One concurrent analysis, bounded provider response/retry; actual installed-model acceptance is required on the chosen host. |
| P1 | No operable deployment instructions | Private environment template, Linux systemd example, health/readiness endpoints, bilingual runbook, backup and rollback steps. |
| P1 | Challenge-oriented README | Short product-first English/Chinese READMEs, actual synthetic browser screenshots and deployment diagram. Historical challenge docs remain in repository history/docs. |

## Release acceptance and limitations

The synthetic private smoke test uses a temporary TLS certificate and verifies trust without disabling certificate validation. It checks authentication, origin/host rejection, private storage lock, revision conflict, two-document adjudication, delivery generation, estimate, verified package export, and stopped-service backup/restore/restart. The separate Chromium browser test signs in to the private profile, uses the UI to adjudicate conflicts, and checks rendered architecture SVG. Both use fictional case data. CI also runs the existing unit/integration and browser suite.

Actual host deployment is **not** established by these checks. Before use with authorized business data, the owner must verify private ingress, certificate, service account, disk encryption, real off-host encrypted backup/restore, retention, local model, operating baseline and user acceptance on the intended host. No SLA, adoption or time-saved metric is claimed.

Public/multi-user release requires identity-backed per-case authorization, reviewer attribution, transaction-backed multi-instance persistence, secrets and retention policy, monitoring/alerts, abuse/load tests and business owner sign-off. The current private profile does not implement these. Do not place it on free serverless hosting with ephemeral filesystem or trial inference.

## Follow-up from the first candidate CI

Run 52727934041 passed the dependency audit, all 353 unit/integration tests, production build and private HTTPS/backup acceptance. Two legacy Chromium checks failed. The flagship impact trace showed the last successful inspection GET completed at 26.956 s, followed by an ECONNRESET at the next GET 6.039 s later (Node's default HTTP keep-alive timeout plus buffer is 6 s). UI mutation responses continued to return 200. The read-only inspection now permits one Playwright ECONNRESET retry and checks the HTTP result; no mutation is retried and no server timeout is raised. The diagram failure test intercepted the Mermaid 11 chunk name after upgrading to Mermaid 13; the renderer actually loaded successfully. It now intercepts a named application-owned lazy renderer entry, asserts the request was blocked, then checks the real quality gate is BLOCKED and fallback component table remains visible.

## Enterprise extension (after PR #3)

The single-operator deployment profile remains available. The separate enterprise profile addresses the previously identified multi-user architecture gaps for one organization:

| Gap | Enterprise candidate |
|---|---|
| Shared credential | Individually issued random credentials, hashed revocable eight-hour sessions, secure cookie and administrative rotation/disable |
| Case isolation | Owner/editor/reviewer/viewer, checked again at the repository transaction boundary; nonmembers cannot enumerate or fetch cases |
| Independent review | Reviewer-only approval/adjudication/export; authenticated reviewer identity; contributor history blocks role-switch self-review |
| JSON and process-local concurrency | PostgreSQL state and membership, per-case row locks plus revision checks, global advisory lock for model analysis |
| Audit attribution and integrity | Append-only runtime privilege; case mutation and separate actor/action/target/revision audit committed atomically; account administration and ownership transfer recorded |
| Recovery | Native PostgreSQL backup/restore procedure and CI dump/restore check; restored authentication sessions invalidated |

Local real PostgreSQL 18.7 acceptance exercised separate HTTPS server processes racing on the same revision (one 200, one 409), outsider denial, role-switch denial, revoked access, authenticated conflict adjudication and gated export hash, injected audit failure rolling back the case, and persistence after restarting the app. Disposable fictional data only, no external model access. A distinct browser test and CI native backup restore gate are included. The enterprise candidate's evidence does not imply production hosting, public SaaS readiness, real client adoption, institutional IAM/SSO/MFA, or an independently immutable external log. See [enterprise deployment](enterprise-deployment.md) for operational gates.
