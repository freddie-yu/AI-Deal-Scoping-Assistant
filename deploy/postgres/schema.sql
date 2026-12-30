-- Run as a separate migration owner, never the runtime login.
BEGIN;
CREATE SCHEMA IF NOT EXISTS deal;
CREATE TABLE IF NOT EXISTS deal.schema_version(version integer PRIMARY KEY CHECK(version=1));
INSERT INTO deal.schema_version VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS deal.users (
 username text PRIMARY KEY CHECK(username ~ '^[a-zA-Z0-9._-]{1,64}$'),
 password_hash text NOT NULL CHECK(password_hash ~ '^[a-f0-9]{64}$'),
 active boolean NOT NULL DEFAULT true
);
CREATE TABLE IF NOT EXISTS deal.login_sessions (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[a-f0-9]{64}$'),
 username text NOT NULL REFERENCES deal.users(username),
 expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS login_expiry ON deal.login_sessions(expires_at);
CREATE TABLE IF NOT EXISTS deal.cases (
 id uuid PRIMARY KEY,
 revision integer NOT NULL CHECK(revision>0),
 operational_revision integer NOT NULL CHECK(operational_revision>=0),
 body jsonb NOT NULL CHECK(jsonb_typeof(body)='object' AND body ?& ARRAY['id','revision','operationalRevision'] AND body->>'id'=id::text AND (body->>'revision')::int=revision AND (body->>'operationalRevision')::int=operational_revision)
);
CREATE TABLE IF NOT EXISTS deal.members (
 case_id uuid REFERENCES deal.cases(id) ON DELETE CASCADE,
 username text REFERENCES deal.users(username),
 role text NOT NULL CHECK(role IN ('owner','editor','reviewer','viewer')),
 PRIMARY KEY(case_id,username)
);
CREATE INDEX IF NOT EXISTS members_user ON deal.members(username,case_id);
CREATE UNIQUE INDEX IF NOT EXISTS one_case_owner ON deal.members(case_id) WHERE role='owner';
-- No customer text, secrets, email, IP or raw request content. No FK to cases:
-- deletion purges case and memberships, while decision records remain.
CREATE TABLE IF NOT EXISTS deal.audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 actor text NOT NULL,
 case_id uuid,
 action text NOT NULL,
 target text,
 permission text NOT NULL CHECK(permission IN ('read','edit','review','manage','export','create')),
 revision integer,
 operational_revision integer,
 member text,
 member_role text
);
CREATE INDEX IF NOT EXISTS audit_case ON deal.audit(case_id,id DESC);
REVOKE ALL ON SCHEMA deal FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA deal FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA deal FROM PUBLIC;
COMMIT;
