import pg from "pg";
import "dotenv/config";

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export async function initDb() {
  await pool.query(`
        CREATE TABLE IF NOT EXISTS superthreads (
            id SERIAL PRIMARY KEY,
            title TEXT NOT NULL,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS subthreads (
            id SERIAL PRIMARY KEY,
            super_thread_id INTEGER NOT NULL REFERENCES superthreads(id) ON DELETE CASCADE,
            title TEXT NOT NULL,
            topic TEXT DEFAULT 'General',
            body TEXT DEFAULT '',
            author TEXT DEFAULT 'guest',
            created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          username VARCHAR(32) NOT NULL UNIQUE,
          email VARCHAR(255) NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS sessions (
          sid TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL
        );

        ALTER TABLE subthreads
          ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id);

        `);
}
