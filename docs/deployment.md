# Private HTTPS deployment

[中文](deployment.zh-CN.md)

This is a self-hosted, one-operator deployment profile. It is not public SaaS. Only synthetic or authorized sanitized cases should be used. The application serves React and its API from one Node process, stores cases on a persistent disk and optionally calls local Ollama. No external model API is enabled in the product.

## 1. Choose a host

Use a trusted Linux machine or VM with Node.js 24, persistent storage, a trusted TLS certificate and an owner-controlled network. Run as an unprivileged account. This profile does not require a paid database or cloud API. A host, domain, certificate and model hardware are separate infrastructure decisions.

Keep the default loopback bind unless the host must be reachable over an approved private network/VPN. Configure a host firewall to restrict the HTTPS port to the operator's device or private network. Do not expose Ollama (11434), a data directory, or the local demo server.

Do not use ephemeral/serverless disks, multiple replicas, public anonymous URLs or a shared operator credential. This profile uses a single JSON writer and is not a substitute for an authenticated multi-user PostgreSQL service.

## 2. Build and configure

From the repository root:

```sh
npm ci
npm run build
node scripts/generate-operator-secret.mjs
```

Save the 64-character generated password in a password manager. Put only the generated SHA-256 digest in the environment file. Never put either value, real case data, or TLS key material in Git. Do not choose a human-memorable password.

Obtain a TLS certificate and key trusted by the operator's device for the exact configured HTTPS origin. A private CA is suitable on an approved internal network. Never disable certificate verification for real use. The included smoke test creates its own disposable certificate; it is not a deployment certificate.

Create a fresh owner-only data directory on an encrypted persistent volume. On Linux set mode `0700`; TLS private key and environment file must be readable only by the operator/service account (e.g. `0600` or equivalent narrowly scoped ACLs). On Windows, configure equivalent ACLs before handling any data; the systemd template below is Linux-specific.

Copy [private.env.example](../deploy/private.env.example) outside the repository and edit:

| Setting | Example / purpose |
|---|---|
| `APP_MODE` | `private` |
| `APP_ORIGIN` | `https://deal.example.internal:3443`; matching DNS/certificate required |
| `APP_BIND` | `127.0.0.1` (default), or a chosen private IPv4 address |
| `APP_OPERATOR` | `operator` |
| `APP_PASSWORD_SHA256` | Generated 64-character digest |
| `DATA_DIR` | New absolute persistent path, e.g. `/var/lib/deal-scoping` |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | Absolute paths to PEM certificate chain and key |
| `PILOT_LOCAL_MODEL` | Optional installed Ollama model; unset for tagged input |

The server listens on the port in the origin (443 if omitted). Use an unprivileged port such as 3443. Private mode refuses missing settings, unsafe storage, non-HTTPS requests, an unexpected host, unauthenticated access, and writes without the matching Origin header. It disables demo creation; start with a fresh dedicated directory.

Start in the foreground first:

```sh
node --env-file=/absolute/path/private.env dist/server/server/main.js
```

Open the configured HTTPS address and use the operator name and generated password in the browser's authentication prompt. Use a private browser profile; HTTP Basic credentials can remain cached until the browser closes. No independent reviewer accounts exist yet.

For Linux service operation, use [deal-scoping.service](../deploy/deal-scoping.service) as a template. Create the dedicated `deal-scoping` OS account, install the built release under `/opt/deal-scoping`, set the real Node 24 executable path, and place the environment and certificates under `/etc/deal-scoping` with restricted permissions. Confirm data path and service identity before enabling it:

```sh
sudo cp deploy/deal-scoping.service /etc/systemd/system/deal-scoping.service
sudo systemctl daemon-reload
sudo systemctl enable --now deal-scoping
sudo systemctl status deal-scoping
```

Certificate renewal and service restart must be included in the operator's rotation plan. Rotate the generated credential by replacing its hash and restarting; do not share credentials or store them in command history. No proxy configuration is assumed: Node terminates TLS directly.

## 3. Verify before use

Run `node scripts/check-private.mjs` after building (requires OpenSSL). It starts an isolated private server, verifies certificate trust, denial of anonymous/foreign-origin requests, synthetic multi-document adjudication, generated output, estimate, export SHA-256, exclusive storage, backup/restore and restart. It does not probe your real host. The browser test also checks authenticated UI and diagram rendering in an isolated test context.

On the actual host, verify the browser certificate is valid, the page is inaccessible without credentials, and an authenticated `/api/ready` returns writable storage. `/api/health` reports process/intake mode; readiness is a disk-write probe, **not** local model readiness or an uptime guarantee. Use a synthetic case from input through export, restart and reopen it. For natural language, start Ollama locally, check the chosen model is installed, and run a fresh sanitized example through strict validation. Do not use the trial AMD evaluation endpoint for production traffic.

All mutations use revision checks; only one analysis runs at a time in private mode. A busy analysis returns 429; wait for completion instead of automatically retrying an ambiguous request.

## 4. Backup, restore and rollback

Current and previous snapshots are in `DATA_DIR`. Files are plaintext at application level, so use encrypted disks and an approved encrypted backup destination. A previous snapshot is not an independent backup.

Stop the service gracefully and confirm it is stopped. Copy and verify all case snapshots with a new destination (no overwrite):

```sh
node scripts/private-backup.mjs backup /var/lib/deal-scoping /secure-backups/deal-2026-12-30
node scripts/private-backup.mjs restore /secure-backups/deal-2026-12-30 /var/lib/deal-scoping-restored
```

The backup command refuses an active writer, copies validated snapshots and records SHA-256 hashes. Restore refuses a mismatched manifest or existing destination. Run the restored directory as an isolated instance on a separate approved origin, confirm a case and export receipt, then switch only after operator sign-off. Backups are not automatically encrypted or uploaded. Schedule encrypted off-host backups and rehearse restore according to your retention policy.

If the process crashes, the exclusive lock intentionally stays behind. Confirm no writer exists (including on the original host), preserve the directory/previous snapshots, then remove only the stale `.server.lock` and restart. Never delete a live lock. Keep the previous tested app release plus a compatible backup; do not overwrite the only copy of data on rollback.

## 5. Before allowing real business data

**Still required:** host owner approval, trusted TLS/firewall and disk encryption verification, a backup/restore rehearsal on that host, approved local model acceptance, dependency/security monitoring, retention and access policy, and real stakeholder acceptance. For multiple operators add identity-backed RBAC and isolated case access, transactional durable storage, audit attribution, monitoring/alerts and tested scaling. Model performance on archived synthetic tasks is not a production SLA. Use only authorized sanitized inputs until the owner approves the controls and workflow.
