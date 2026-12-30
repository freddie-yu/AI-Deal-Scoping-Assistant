# AI Deal Scoping Assistant

[简体中文](README.zh-CN.md) · [Deployment guide](docs/deployment.md) · [Model evaluation](docs/pilot/deepseek-v2-evaluation.md) · [Readiness audit](docs/production-readiness.md)

Turn discovery notes into a reviewed project scope, solution design, delivery estimate and handoff package. Built for pre-sales and delivery teams that need to understand what was agreed, what is still unknown, and where each decision came from.

## What it does

- **Capture requirements.** Paste text or Markdown from multiple sources; keep original quotes and versions.
- **Resolve disagreements.** Compare conflicting claims, record a human decision and block approval until reconciliation is reviewed.
- **Plan delivery.** Generate and review a PRD, AWS reference architecture, data/integration strategy and workstreams.
- **Estimate and hand off.** Review quantities, rates and capacity; calculate effort and indicative cost; check impact and quality before exporting Markdown.

![Two source documents with a recorded conflict, in a synthetic case](docs/images/private-conflict.png)

## Try it locally in minutes

Requires **Node.js 24.x** and npm. No account, API key or cloud database is needed.

```sh
git clone https://github.com/freddie-yu/AI-Deal-Scoping-Assistant.git
cd AI-Deal-Scoping-Assistant
npm ci
npm run build
npm start
```

Open **http://127.0.0.1:3001**. Pick a demo scenario, or create a sanitized case. In the latter, choose **Pilot**, paste one tagged statement per line (e.g. `FR | HIGH | Staff review order exceptions.`), confirm sanitization, then analyze. See [sample input](docs/pilot/synthetic-order-intake.txt).

Review the requirements and open questions → approve the scope → generate and accept the connected proposals → calculate the estimate → run the quality gate and export. Save the session ID to reopen the case.

For free-text analysis, install a suitable local Ollama model, start Ollama on `127.0.0.1:11434`, and set `PILOT_LOCAL_MODEL` to the installed model name before starting the app. Without it, structured intake works offline. There is no remote AI fallback.

## Deploy for an internal team

Use PostgreSQL-backed enterprise mode for multiple named users, case-scoped roles, independent review, transaction-safe writes and audit history. Start with the [enterprise deployment guide](docs/enterprise-deployment.md). No public or multi-tenant deployment is implied.

![Enterprise architecture](docs/images/enterprise-architecture.svg)

[See the real reviewer browser screenshot](docs/images/enterprise-reviewer.png) (fictional case).

## Private deployment

![Single-operator self-hosted deployment](docs/images/deployment-architecture.svg)

The private HTTPS profile is designed for **one designated operator on a trusted host**, not an anonymous public service. It requires a trusted TLS certificate, a generated operator credential and a dedicated persistent directory.

After building:

```sh
node scripts/generate-operator-secret.mjs
# Copy deploy/private.env.example outside the repo and fill in the settings.
node --env-file=/absolute/path/private.env dist/server/server/main.js
```

Open the configured HTTPS origin and sign in with the generated password. The [deployment guide](docs/deployment.md) covers Linux service setup, network restrictions, TLS, local AI, backups, restore and acceptance checks. Do not use stateless serverless hosting or share the credential among users.

**Private profile boundary:** single-operator, sanitized cases; not multi-tenant or certified for confidential customer data. No claim of a live customer production deployment. The cloud recommendations are AWS reference templates, not auto-provisioned infrastructure.

## Output and verification

![AWS reference architecture rendered for a synthetic case](docs/images/private-architecture.png)

```sh
npm run typecheck
npm test
npm run build
node scripts/check-private.mjs
npx playwright install chromium
npm run test:e2e
```

The private deployment check requires OpenSSL. It uses a disposable TLS certificate and synthetic data; it exercises authentication, reconciliation, estimating, export integrity and backup/restore. See [GitHub Actions](https://github.com/freddie-yu/AI-Deal-Scoping-Assistant/actions) and the [multi-document evaluation](docs/pilot/multi-document-reconciliation.md).

Estimates are planning ranges, not binding quotes. Missing rates/capacity remain unavailable. Human decisions remain visible; do not send real or confidential client data without authorization.
