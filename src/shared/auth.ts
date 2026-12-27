import { z } from 'zod'

export const login = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).refine(value => new TextEncoder().encode(value).length <= 72)
})
export const signup = login.extend({ name: z.string().trim().min(1).max(100) })
export const userSchema = z.object({
  id: z.uuid(), email: z.string(), name: z.string(), role: z.enum(['fan','admin'])
})
export type User = z.infer<typeof userSchema>
export type Session = { token: string, user: User }
