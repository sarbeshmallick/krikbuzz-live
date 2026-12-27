import { Pool } from 'pg'
import bcrypt from 'bcryptjs'
import type { Config } from './config.js'
import { migration } from './schema.js'

export interface Database {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>
}

export function poolOptions(connectionString: string) {
  const url = new URL(connectionString)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase())
  // pg connection-string SSL options otherwise override the explicit pool setting.
  if (!local) {
    for (const key of ['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']) {
      url.searchParams.delete(key)
    }
  }
  return { connectionString: url.href, ssl: local ? false : { rejectUnauthorized: false } }
}

export function createPool(url: string) {
  const pool = new Pool(poolOptions(url))
  pool.on('error', error => console.error('Idle database connection failed', error.name))
  return pool
}

export async function initialize(db: Database, config: Config) {
  await db.query(migration)
  for (const role of ['admin','fan'] as const) {
    const { email, password } = config[role]
    const existing = await db.query('SELECT id FROM users WHERE email = $1', [email])
    if (existing.rows.length) continue
    await db.query(
      `INSERT INTO users (id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (email) DO NOTHING`,
      [crypto.randomUUID(), email, await bcrypt.hash(password, 10),
        role === 'admin' ? 'Admin' : 'Demo Fan', role]
    )
  }
  await db.query(`INSERT INTO matches (id,title,team_a,team_b,status,total_overs)
    VALUES ('demo','IND vs AUS T20 Demo','IND','AUS','live',5)
    ON CONFLICT (id) DO NOTHING`)
}

