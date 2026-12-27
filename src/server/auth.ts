import { Router, type RequestHandler } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { login, signup, userSchema, type User, type Session } from '../shared/auth.js'
import type { Database } from './db.js'

declare global {
  namespace Express {
    interface Request { user?: User }
  }
}

export function authenticate(secret: string): RequestHandler {
  return (req, res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1]
    try {
      req.user = userSchema.parse(jwt.verify(token ?? '', secret, { algorithms: ['HS256'] }))
    } catch {
      res.status(401).json({ error: 'Unauthorized' })
      return
    }
    next()
  }
}

export function requireRole(role: User['role']): RequestHandler {
  return (req, res, next) => {
    if (!req.user) res.status(401).json({ error: 'Unauthorized' })
    else if (req.user.role !== role) res.status(403).json({ error: 'Forbidden' })
    else next()
  }
}

export function authRoutes(db: Database, secret: string) {
  const router = Router()
  function session(row: unknown): Session {
    const user = userSchema.parse(row)
    return { token: jwt.sign(user, secret, { expiresIn: '24h' }), user }
  }

  router.post('/signup', async (req, res) => {
    const input = signup.safeParse(req.body)
    if (!input.success) return res.status(400).json({ error: 'Invalid signup details' })
    const { email, password, name } = input.data
    const result = await db.query(
      `INSERT INTO users (id,email,password_hash,name,role) VALUES ($1,$2,$3,$4,'fan')
       ON CONFLICT (email) DO NOTHING RETURNING id,email,name,role`,
      [crypto.randomUUID(), email, await bcrypt.hash(password, 10), name]
    )
    if (!result.rows.length) return res.status(409).json({ error: 'Email already registered' })
    res.status(201).json(session(result.rows[0]))
  })

  const credentials = userSchema.extend({ password_hash: z.string() })
  router.post('/login', async (req, res) => {
    const input = login.safeParse(req.body)
    if (!input.success) return res.status(400).json({ error: 'Invalid login details' })
    const { email, password } = input.data
    const result = await db.query(
      'SELECT id,email,name,role,password_hash FROM users WHERE email = $1', [email]
    )
    const row = credentials.optional().parse(result.rows[0])
    if (!row || !(await bcrypt.compare(password, row.password_hash))) {
      return res.status(401).json({ error: 'Invalid email or password' })
    }
    res.json(session(row))
  })
  return router
}
