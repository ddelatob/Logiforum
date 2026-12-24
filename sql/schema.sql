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

CREATE INDEX IF NOT EXISTS idx_comments_subthread_id_created_at ON comments (subthread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_comments_parent_comment_id ON comments (parent_comment_id);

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