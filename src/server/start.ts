import { readConfig } from './config.js'
import { createPool, initialize } from './db.js'
import { createService } from './http.js'
import type { RequestHandler } from 'express'
import { once } from 'node:events'

export async function start(dev?: RequestHandler) {
  const config = readConfig()
  const pool = createPool(config.url)
  try {
    await initialize(pool, config)
    const { server, sockets, simulator } = createService(pool, config.secret, dev, config.retention)
    server.listen(config.port)
    await once(server, 'listening')
    simulator.start(config.interval)
    console.log('Krikbuzz Live listening on port', config.port)
    function shutdown() {
      simulator.stop()
      for (const client of sockets.clients) client.terminate()
      sockets.close()
      server.close(() => void pool.end())
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
  } catch (err) {
    await pool.end()
    throw err
  }
}
