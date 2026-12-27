import { createServer } from 'vite'
import { start } from './start.js'

const vite = await createServer({ server: { middlewareMode: true, hmr: false } })
try {
  await start(vite.middlewares)
} catch (err) {
  await vite.close()
  throw err
}
