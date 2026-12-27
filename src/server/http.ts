import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { WebSocketServer } from 'ws'
import { authRoutes } from './auth.js'
import type { Database } from './db.js'
import { matches } from './matches.js'
import { attachHub } from './hub.js'

export function createService(db: Database, secret: string, dev?: RequestHandler, retention = 4000) {
  const app = express()
  const server = createServer(app)
  const sockets = new WebSocketServer({ server, path: '/ws', maxPayload: 65536 })
  const broadcast = attachHub(sockets,db)
  const simulator = matches(db,secret,broadcast,retention)
  server.once('close',simulator.stop)
  app.disable('x-powered-by')
  app.get('/api/health', (_, res) => res.json({ status: 'ok' }))
  app.use('/api/auth', express.json({ limit: '16kb' }), authRoutes(db, secret))
  app.use('/api/matches', simulator.router)
  const missing: RequestHandler = (_, res) => { res.status(404).json({ error: 'Not found' }) }
  app.use(['/api','/ws'], missing)
  if (dev) app.use(dev)
  else {
    const root = resolve('dist/client')
    app.use(express.static(root))
    app.get('/{*path}', (_, res) => res.sendFile(resolve(root, 'index.html')))
  }
  app.use(missing)
  const errors: ErrorRequestHandler = (err, _, res, next) => {
    if (res.headersSent) return next(err)
    const status = Number(err.status)
    if (Number.isInteger(status) && status >= 400 && status < 500) {
      res.status(status).json({ error: 'Invalid request' })
    } else {
      console.error('Request failed', err.name)
      res.status(500).json({ error: 'Internal server error' })
    }
  }
  app.use(errors)

  return { app, server, sockets, broadcast, simulator }
}


