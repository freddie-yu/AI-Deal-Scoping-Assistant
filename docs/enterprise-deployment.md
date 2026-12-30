# Deploy for an internal team

[中文](enterprise-deployment.zh-CN.md) · [Private single-operator setup](deployment.md)

Use the enterprise profile for one organization, multiple named participants and isolated cases. It retains the same source-linked review and estimation workflow. PostgreSQL replaces local files; the local and private profiles are unchanged.

## Roles and data flow

| Role in a case | Can do |
| --- | --- |
| Owner | Create a case, manage participants, prepare scope and proposals, inspect audit, delete case |
| Editor | Intake, analyze, report conflicts, prepare proposals, calculate estimate, run gate |
| Reviewer | Resolve/dismiss conflicts, review sources/requirements/proposals/estimation, approve scope, acknowledge warnings, export |
| Viewer | Read the assigned case and previews; cannot mutate or create an export receipt |

Accounts are issued by a database administrator, not self-registered. All active accounts may create their own cases. Case owners assign existing accounts. Editors and reviewers must be different contributors: prior edit/create history blocks role-switch self-review, and prior review/export history blocks subsequent editing. A reviewer account is derived from the signed-in identity rather than a form alias. Case access is checked in the repository even if an API is called directly; a nonmember gets 404. A viewer can see and copy material already visible to them; this is not DRM.

The browser uses an eight-hour, server-revocable Secure, HttpOnly, SameSite=Strict cookie, with the token hash in PostgreSQL. The server accepts writes only from the configured HTTPS origin. Case state, revisions and a separate append-only audit event commit together in a transaction. Concurrent changes lock the case and compare revisions; a stale writer gets 409. ACL changes use the same lock. A database advisory lock permits at most one model analysis across all service instances.

## 1. Prepare a trusted host and database

Use Node.js 24.x and PostgreSQL 18 (tested). Use an internal network/VPN, trusted HTTPS certificate, restricted firewall, encrypted disks, separate encrypted backup destination and a DB account limited to this installation. No trial AI API is needed. Do not expose this profile to anonymous public traffic.

Create a dedicated database and two separate login roles using your PostgreSQL administration tools:
- Migration owner: owns the installation database/schema and may administer the app account records. Keep its credentials out of the service.
- Runtime login (e.g. `deal_runtime`): no superuser, create database, create role, schema create, BYPASSRLS or membership in elevated roles. Use a securely generated DB password and restrict database CONNECT. Do not reuse another application's roles or database.

The app uses the PostgreSQL URL without query parameters and validates the DB TLS certificate. Supply `DB_CA_FILE` for a private CA. `DB_LOCAL_PLAINTEXT=1` is allowed on loopback for disposable development only.

## 2. Build, migrate and issue accounts

```sh
git clone https://github.com/freddie-yu/AI-Deal-Scoping-Assistant.git
cd AI-Deal-Scoping-Assistant
npm ci
npm run build
# Put DATABASE_ADMIN_URL and optionally DB_CA_FILE in a protected file outside the repo.
node --env-file=/secure/enterprise-admin.env scripts/enterprise-admin.mjs migrate deal_runtime
node --env-file=/secure/enterprise-admin.env scripts/enterprise-admin.mjs issue alice
node --env-file=/secure/enterprise-admin.env scripts/enterprise-admin.mjs issue bob
```

Store issued random passwords in the organization's approved password manager and deliver separately via an authorized secure channel. The CLI prints the password once; avoid shell capture/logs. Use `rotate USER`, `disable USER`, `enable USER` to administer accounts (all existing sessions revoked). For a departed case owner, an authorized administrator can run `transfer CASE_UUID NEW_OWNER`; the former owner becomes editor and retains historical audit entries. Disable/revoke them if appropriate. Record the human change approval outside the application; administrative audit actor is the dedicated admin service.

## 3. Run the service

Copy [the enterprise environment template](../deploy/enterprise.env.example) outside the repo. Set the exact HTTPS origin, TLS paths and runtime `DATABASE_URL`. Keep secrets in a file limited to the service account; do not give the service admin credentials.

```sh
node --env-file=/secure/enterprise.env dist/server/server/main.js
```

Use the dedicated [enterprise systemd service](../deploy/deal-scoping-enterprise.service) with the enterprise environment file and service user. No JSON storage directory is required. For free-text AI analysis, install a suitable local Ollama model separately and expose it on loopback only. Structured tagged intake works without AI. Keep the service behind network controls and monitor authenticated readiness, error rates, DB pool saturation and model timeouts.

Sign in as Alice → create a sanitized case → add Bob as reviewer under Case access → prepare input and analyze → Bob opens My cases, reviews and approves → Alice generates proposals, Bob accepts → Alice prepares and calculates estimate after Bob reviews basis → run quality gate → Bob acknowledges warnings and exports. Owners can inspect the latest 200 audit events. Refresh the case list before changing another participant's work; stale writes are rejected.

## 4. Backup and recover

Use PostgreSQL-native encrypted backups, not the JSON backup script. Schedule `pg_dump -Fc` or managed backup for the dedicated DB; record SHA-256 and store on separately authorized encrypted storage. Role definitions/privileges must be recreated on a new cluster. To recover, restore to a **new** database with `pg_restore --exit-on-error`, verify case states, ACLs, audit and export hashes, invalidate restored logins with `DELETE FROM deal.login_sessions` as administrator, and test sign-in and access before switching runtime connection. Rehearse recovery against the actual host and set retention/RPO/RTO with the owner. Deletion removes live case and ACL rows, not off-host backups or already downloaded files. Audit metadata remains.

## Before broader production

This is an internal single-organization foundation, not a public multi-tenant SaaS. Dedicated local credentials do not implement SSO/MFA, self-service recovery, or directory sync. The application database account is trusted to access all case rows; there is no independent tenant RLS or DB-admin-proof audit. Audit captures committed action, actor and revisions, not full old/new snapshots or all reads/denials; export receipts and domain change history remain in case state. An external append-only log, institutional retention/legal hold, alerting, security review, capacity/load/SLO testing, verified off-host recovery, approved real-model handling and real authorized business-user acceptance remain deployment-specific release gates.

Existing local/private JSON cases are not silently migrated. Keep those stores separate. Start with a new sanitized case; plan an authorized, validated and auditable import separately if legacy business records must be moved.
