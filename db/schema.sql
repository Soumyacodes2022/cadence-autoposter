-- Cadence database schema (PostgreSQL 14+). Safe to run repeatedly.

-- One per browser session. Everything a visitor creates is scoped to it.
CREATE TABLE IF NOT EXISTS workspaces (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Short-lived OAuth "state". Holds a user-supplied client secret (encrypted)
-- only for the seconds between redirect and callback, then the row is deleted.
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash        text        PRIMARY KEY,
  workspace_id      uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  client_id         text        NOT NULL,
  client_secret_enc text,
  expires_at        timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS connections (
  workspace_id      uuid        PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  provider          text        NOT NULL CHECK (provider IN ('linkedin', 'simulator')),
  member_sub        text        NOT NULL,
  display_name      text        NOT NULL,
  avatar_url        text,
  access_token_enc  text        NOT NULL,   -- AES-256-GCM, never plaintext
  scopes            text        NOT NULL DEFAULT '',
  token_expires_at  timestamptz NOT NULL,
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Lets a returning member find their workspace again after losing the cookie.
CREATE UNIQUE INDEX IF NOT EXISTS connections_one_per_member
  ON connections (member_sub) WHERE provider = 'linkedin';

CREATE TABLE IF NOT EXISTS posts (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  -- The account the post was written for. Checked again at publish time.
  provider          text        NOT NULL CHECK (provider IN ('linkedin', 'simulator')),
  author_sub        text        NOT NULL,

  content           text        NOT NULL,
  content_hash      text        NOT NULL,
  scheduled_at      timestamptz NOT NULL,

  status            text        NOT NULL DEFAULT 'scheduled'
                    CHECK (status IN ('scheduled', 'processing', 'published', 'failed')),
  attempt_count     int         NOT NULL DEFAULT 0,
  max_attempts      int         NOT NULL DEFAULT 5,
  next_attempt_at   timestamptz NOT NULL,

  -- Worker lease. Every write by a worker must still hold lock_token.
  lock_token        uuid,
  lock_expires_at   timestamptz,
  -- Set immediately before the request leaves. If a worker dies and this is
  -- set, the post may be live, so it is never retried automatically.
  send_started_at   timestamptz,
  outcome_unknown   boolean     NOT NULL DEFAULT false,

  linkedin_post_urn text,
  published_at      timestamptz,
  last_error_code   text,
  last_error_message text,

  idempotency_key   text        NOT NULL,
  simulate_scenario text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, idempotency_key)
);

-- The same text cannot be queued twice for one author while it is pending, or
-- while we do not know whether an earlier copy went out.
CREATE UNIQUE INDEX IF NOT EXISTS posts_no_duplicate_pending
  ON posts (author_sub, content_hash)
  WHERE status IN ('scheduled', 'processing') OR outcome_unknown;

CREATE INDEX IF NOT EXISTS posts_due ON posts (next_attempt_at) WHERE status = 'scheduled';
CREATE INDEX IF NOT EXISTS posts_leases ON posts (lock_expires_at) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS posts_by_workspace ON posts (workspace_id, created_at DESC);

-- Append-only history of everything that happened to a post.
CREATE TABLE IF NOT EXISTS post_events (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  post_id     uuid        NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  type        text        NOT NULL,
  level       text        NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'success', 'warn', 'error')),
  message     text        NOT NULL,
  data        jsonb       NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS post_events_by_post ON post_events (post_id, id);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_id     text        PRIMARY KEY,
  last_seen_at  timestamptz NOT NULL DEFAULT now()
);
