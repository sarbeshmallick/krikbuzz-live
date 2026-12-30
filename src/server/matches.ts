import { Router, json } from 'express'
import { z } from 'zod'
import { events, type Ball, type Outcome } from '../shared/feed.js'
import { authenticate, requireRole } from './auth.js'
import type { Database } from './db.js'
import { calculate, delivery } from './cricket.js'
import { history, reset, save, sequence, states } from './feed.js'
import { cursor, type attachHub } from './hub.js'
import { leaderboard, overResult, predictionRoutes } from './predictions.js'
import { chatRoutes } from './chat.js'
import { createLLM } from './llm.js'
import { commentaryQueue } from './commentary.js'
import { askRoutes } from './ask.js'
import { summaries } from './summaries.js'

const input = z.object({
  count: z.number().int().positive().max(12).default(1),
  event: z.enum(events).optional()
}).strict()

// 
function randomEvent(): Outcome {
  const outcomes: Outcome[] = ['dot','dot','dot','single','single','single','single',
    'single','four','four','six','wicket','wide','noball']
  return outcomes[Math.floor(Math.random() * outcomes.length)]
}

export function matches(db: Database, secret: string, broadcast: ReturnType<typeof attachHub>, retention: number) {
  const router = Router()
  const generate = createLLM()
  const commentary = commentaryQueue(db,generate,broadcast)
  const recaps = summaries(db,generate,broadcast)
  const queues = new Map<string, Promise<unknown>>()
  const pauses = new Map<string, NodeJS.Timeout>()
  let timer: NodeJS.Timeout | undefined
  let stopped = false

  function enqueue<T>(id: string, work: () => Promise<T>) {
    const previous = queues.get(id) ?? Promise.resolve()
    const task = previous.then(work, work)
    queues.set(id, task)
    const cleanup = () => { if (queues.get(id) === task) queues.delete(id) }
    task.then(cleanup,cleanup)
    return task
  }

  function scheduleReset(id: string) {
    if (stopped || pauses.has(id)) return
    const timeout = setTimeout(() => {
      enqueue(id, async () => {
        const score = await reset(db,id,retention)
        pauses.delete(id)
        if (score) broadcast(id, { type:'match_reset', score })
      }).catch(() => {
        console.error('Match reset failed')
        pauses.delete(id)
        scheduleReset(id)
      })
    },6000)
    pauses.set(id,timeout)
  }

  function simulate(id: string, count: number, event?: Outcome) {
    return enqueue(id, async () => {
      const [match] = await states(db,id)
      if (!match) return null
      const balls: Ball[] = []
      if (match.status === 'completed') scheduleReset(id)
      if (match.status !== 'live') return balls
      let lastSeq = sequence(match.cursor)
      for (let i=0; i<count; i++) {
        const before = calculate(match,match.deliveries,lastSeq)
        const next = delivery(match,before,event ?? randomEvent())
        match.deliveries.push(next)
        const { score, finished } = calculate(match,match.deliveries,lastSeq)
        const changeEnds = finished && score.innings === 1
        const result = overResult(next,match.deliveries)
        const ball = await save(db,next,score,changeEnds,result)
        lastSeq = ball.seq
        balls.push(ball)
        broadcast(id,ball)
        if (finished) recaps.enqueue(match,match.deliveries,ball)
        commentary.enqueue(ball)
        if (result) {
          broadcast(id,{type:'prediction_update',cycleNumber:score.cycleNumber,
            innings:score.innings,over:next.over_number,actualRuns:result.runs})
          try {
            broadcast(id,{type:'leaderboard_update',cycleNumber:score.cycleNumber,
              leaderboard:await leaderboard(db,id)})
          } catch {
            console.error('Leaderboard refresh failed')
          }
        }
        if (changeEnds) {
          match.current_innings = 2
          match.target = score.runs + 1
          match.deliveries = []
        } else if (finished) {
          broadcast(id,{ type:'match_end', score:ball.score })
          scheduleReset(id)
          break
        }
      }
      return balls
    })
  }

  router.use(predictionRoutes(db,secret,enqueue))
  router.use(chatRoutes(db,secret,broadcast,generate))
  router.use(askRoutes(db,generate))
  router.use(recaps.router)
  router.get('/', async (_, res) => {
    const list = await states(db)
    res.json({ matches:list.map(m => ({
      id:m.id, title:m.title, totalOvers:m.total_overs,
      ...calculate(m,m.deliveries,sequence(m.cursor)).score
    })) })
  })
  router.get('/:id/balls', async (req,res) => {
    const since = cursor.optional().safeParse(req.query.since)
    if (!since.success) return res.status(400).json({ error:'Invalid since' })
    res.json({ balls:await history(db,req.params.id,since.data) })
  })
  router.post('/:id/simulate', authenticate(secret), requireRole('admin'), json({ limit:'4kb' }), async (req,res) => {
    const data = input.safeParse(req.body ?? {})
    if (!data.success) return res.status(400).json({ error:'Invalid simulation' })
    const balls = await simulate(String(req.params.id),data.data.count,data.data.event)
    if (!balls) return res.status(404).json({ error:'Match not found' })
    if (!balls.length) return res.status(409).json({ error:'Match paused' })
    res.json({ balls })
  })

  function start(interval: number) {
    let busy = false
    timer = setInterval(async () => {
      if (busy || pauses.has('demo')) return
      busy = true
      try { await simulate('demo',1) }
      catch { console.error('Demo simulation failed') }
      finally { busy = false }
    },interval)
  }
  function stop() {
    stopped = true
    commentary.stop()
    clearInterval(timer)
    for (const timeout of pauses.values()) clearTimeout(timeout)
  }
  return { router, start, stop }
}

