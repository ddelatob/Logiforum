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
        `);
}
