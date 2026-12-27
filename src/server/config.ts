import 'dotenv/config'
import { z } from 'zod'
import { login } from '../shared/auth.js'

export function readConfig(env = process.env) {
  const { PORT, DATABASE_URL, JWT_SECRET } = z.object({
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    JWT_SECRET: z.string().trim().min(1)
  }).parse(env)
  const admin = login.parse({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD })
  const fan = login.parse({ email: env.DEMO_FAN_EMAIL, password: env.DEMO_FAN_PASSWORD })
  if (admin.email === fan.email) throw new Error('Seed emails must differ')
  const interval = z.coerce.number().int().positive().max(2147483647).default(3000).parse(env.SIM_INTERVAL_MS)
  const retention = z.coerce.number().int().positive().default(4000).parse(env.DEMO_RETENTION_BALLS)
  return { port: PORT, url: DATABASE_URL, secret: JWT_SECRET, admin, fan, interval, retention }
}
export type Config = ReturnType<typeof readConfig>
