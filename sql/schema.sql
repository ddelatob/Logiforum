CREATE TABLE IF NOT EXISTS superthreads (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW ()
);

CREATE TABLE IF NOT EXISTS subthreads (
  id SERIAL PRIMARY KEY,
  super_thread_id INTEGER NOT NULL REFERENCES superthreads (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  topic TEXT DEFAULT 'General',
  body TEXT DEFAULT '',
  author TEXT DEFAULT 'guest',
  created_at TIMESTAMPTZ DEFAULT NOW ()
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(32) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW ()
);

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id BIGSERIAL PRIMARY KEY,
  subthread_id BIGINT NOT NULL REFERENCES subthreads (id) ON DELETE CASCADE,
  parent_comment_id BIGINT REFERENCES comments (id) ON DELETE CASCADE,
  user_id BIGINT REFERENCES users (id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW ()
);

ALTER TABLE comments
ADD COLUMN IF NOT EXISTS parent_comment_id BIGINT REFERENCES comments (id) ON DELETE CASCADE;

ALTER TABLE users
ADD COLUMN IF NOT EXISTS is_admin BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS can_create_superthreads BOOLEAN NOT NULL DEFAULT TRUE,
ADD COLUMN IF NOT EXISTS can_create_subthreads BOOLEAN NOT NULL DEFAULT TRUE,
ADD COLUMN IF NOT EXISTS can_comment BOOLEAN NOT NULL DEFAULT TRUE,
ADD COLUMN IF NOT EXISTS is_suspended BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE superthreads
ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE subthreads
ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE comments
ADD COLUMN IF NOT EXISTS is_locked BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_comments_subthread_id_created_at ON comments (subthread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_comments_parent_comment_id ON comments (parent_comment_id);
CREATE INDEX IF NOT EXISTS idx_users_lower_username_pattern
  ON users (LOWER(username) text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_users_lower_email_pattern
  ON users (LOWER(email) text_pattern_ops);
CREATE INDEX IF NOT EXISTS idx_users_created_at_id
  ON users (created_at DESC, id DESC);

ALTER TABLE subthreads
ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users (id);

ALTER TABLE public.superthreads
ADD COLUMN IF NOT EXISTS user_id integer REFERENCES public.users (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_superthreads_user_id ON public.superthreads (user_id);

ALTER TABLE users
ADD COLUMN IF NOT EXISTS totp_secret_enc TEXT,
ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;

CREATE TABLE IF NOT EXISTS auth_2fa_challenges (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS user_recovery_codes (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS signup_blocks (
  id BIGSERIAL PRIMARY KEY,
  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('email', 'username')),
  normalized_identifier TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (identifier_type, normalized_identifier)
);

CREATE INDEX IF NOT EXISTS idx_signup_blocks_created_at_id
  ON signup_blocks (created_at DESC, id DESC);

CREATE TABLE IF NOT EXISTS site_locks (
  lock_key TEXT PRIMARY KEY,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by INTEGER REFERENCES users (id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO site_locks (lock_key)
VALUES
  ('all_changes'),
  ('signups'),
  ('profile_changes'),
  ('superthread_creation'),
  ('subthread_creation'),
  ('comment_creation')
ON CONFLICT (lock_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS admin_audit_log (
  id BIGSERIAL PRIMARY KEY,
  actor_user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created_at
  ON admin_audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_log_created_at_id
  ON admin_audit_log (created_at DESC, id DESC);