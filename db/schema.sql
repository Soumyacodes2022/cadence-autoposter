-- Cadence database schema (PostgreSQL 14+). Safe to run repeatedly.

-- One per browser session. Everything a visitor creates is scoped to it.
CREATE TABLE IF NOT EXISTS workspaces (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Short-lived OAuth "state". Holds a user-supplied app secret (encrypted)
-- only for the seconds between redirect and callback, then the row is deleted.
CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash        text        PRIMARY KEY,
  workspace_id      uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  platform          text        NOT NULL CHECK (platform IN ('linkedin', 'facebook')),
  client_id         text        NOT NULL,
  client_secret_enc text,
  expires_at        timestamptz NOT NULL
);

-- Facebook only: the Pages a person manages, kept (encrypted) while they pick one.
CREATE TABLE IF NOT EXISTS pending_choices (
  workspace_id uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  platform     text        NOT NULL CHECK (platform IN ('facebook')),
  payload_enc  text        NOT NULL,
  expires_at   timestamptz NOT NULL,
  PRIMARY KEY (workspace_id, platform)
);

-- One connected account per platform per workspace.
CREATE TABLE IF NOT EXISTS connections (
  workspace_id      uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  platform          text        NOT NULL CHECK (platform IN ('linkedin', 'facebook')),
  mode              text        NOT NULL CHECK (mode IN ('live', 'demo')),
  account_id        text        NOT NULL,   -- LinkedIn member id, or Facebook Page id
  display_name      text        NOT NULL,
  avatar_url        text,
  access_token_enc  text        NOT NULL,   -- AES-256-GCM, never plaintext
  scopes            text        NOT NULL DEFAULT '',
  token_expires_at  timestamptz,            -- NULL = does not expire (Facebook Page tokens)
  updated_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, platform)
);

-- A real account belongs to one workspace at a time.
CREATE UNIQUE INDEX IF NOT EXISTS connections_one_per_account
  ON connections (platform, account_id) WHERE mode = 'live';

CREATE TABLE IF NOT EXISTS posts (
  id                uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,

  -- Where the post goes. Checked again at publish time.
  platform          text        NOT NULL CHECK (platform IN ('linkedin', 'facebook')),
  mode              text        NOT NULL CHECK (mode IN ('live', 'demo')),
  author_id         text        NOT NULL,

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

  remote_post_id    text,                   -- LinkedIn urn or Facebook post id
  published_at      timestamptz,
  last_error_code   text,
  last_error_message text,

  idempotency_key   text        NOT NULL,
  simulate_scenario text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),

  UNIQUE (workspace_id, idempotency_key)
);

-- The same text cannot be queued twice for one account while it is pending, or
-- while we do not know whether an earlier copy went out.
CREATE UNIQUE INDEX IF NOT EXISTS posts_no_duplicate_pending
  ON posts (platform, author_id, content_hash)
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

-- Latest engagement numbers read back from a platform for a published post.
CREATE TABLE IF NOT EXISTS post_metrics (
  post_id           uuid        PRIMARY KEY REFERENCES posts(id) ON DELETE CASCADE,
  reactions         int         NOT NULL DEFAULT 0,
  comments          int         NOT NULL DEFAULT 0,
  shares            int         NOT NULL DEFAULT 0,
  recent_comments   jsonb       NOT NULL DEFAULT '[]'::jsonb,
  comments_visible  boolean     NOT NULL DEFAULT true,   -- false when only counts could be read
  note              text,                                -- why the last refresh failed, if it did
  fetched_at        timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE post_metrics ADD COLUMN IF NOT EXISTS comments_known boolean NOT NULL DEFAULT true;
ALTER TABLE post_metrics ADD COLUMN IF NOT EXISTS reactions_known boolean NOT NULL DEFAULT true;

-- Images attached to posts. Stored once per workspace (by content hash) and
-- kept until the post that uses them is removed.
CREATE TABLE IF NOT EXISTS media (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid        NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  sha256        text        NOT NULL,
  mime          text        NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/gif')),
  bytes         int         NOT NULL,
  data          bytea       NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, sha256)
);

CREATE TABLE IF NOT EXISTS post_media (
  post_id   uuid NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  position  int  NOT NULL,
  media_id  uuid NOT NULL REFERENCES media(id),
  PRIMARY KEY (post_id, position)
);

CREATE INDEX IF NOT EXISTS post_media_by_media ON post_media (media_id);
