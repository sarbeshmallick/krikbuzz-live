import { Router, json } from 'express'
import { z } from 'zod'
import { buckets, type Bucket } from '../shared/fans.js'
import type { Leader } from '../shared/fans.js'
import type { Delivery } from '../shared/feed.js'
import { authenticate } from './auth.js'
import type { Database } from './db.js'

const pick = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().positive().max(2147483647),
  bucket: z.enum(buckets)
})

export function scorePrediction(bucket: Bucket, runs: number) {
  const actual = runs <= 5 ? 0 : runs <= 10 ? 1 : 2
  const distance = Math.abs(buckets.indexOf(bucket) - actual)
  return distance === 0 ? 10 : distance === 1 ? 3 : 0
}

export function overResult(ball: Delivery, deliveries: Delivery[]) {
  if (!ball.is_legal || ball.legal_ball_count % 6 !== 0) return null
  const runs = deliveries.reduce((total,b) =>
    b.match_id === ball.match_id && b.cycle_number === ball.cycle_number &&
    b.innings === ball.innings && b.over_number === ball.over_number
      ? total + b.total_runs : total, 0)
  const points = Object.fromEntries(buckets.map(bucket => [bucket,scorePrediction(bucket,runs)]))
  return { runs, points }
}

export async function leaderboard(db: Database, id: string) {
  const { rows } = await db.query(`
    SELECT p.user_id AS "userId", u.name, sum(p.points)::int AS points,
      count(*) FILTER (WHERE p.points=10)::int AS "exactHits",
      count(*) FILTER (WHERE p.points=3)::int AS "closeHits",
      count(*)::int AS "totalScored"
    FROM predictions p JOIN users u ON u.id=p.user_id
    JOIN matches m ON m.id=p.match_id AND m.cycle_number=p.cycle_number
    WHERE p.match_id=$1 AND p.status='scored' AND u.role='fan'
    GROUP BY p.user_id,u.name
    ORDER BY points DESC,"exactHits" DESC,u.name ASC,p.user_id`,[id])
  return rows.map((row,index):Leader => ({rank:index+1,...row as Omit<Leader,'rank'>}))
}

const fields = `p.id, p.cycle_number AS "cycleNumber", p.innings, p.over_number AS "over",
  p.bucket, p.status, p.actual_runs AS "actualRuns", p.points`

type Queue = <T>(id:string, work:()=>Promise<T>) => Promise<T>
export function predictionRoutes(db: Database, secret: string, enqueue: Queue) {
  const router = Router()
  router.get('/:id/leaderboard', async (req,res) => {
    res.json({leaderboard:await leaderboard(db,req.params.id)})
  })
  router.get('/:id/predictions/me', authenticate(secret), async (req,res) => {
    const { rows } = await db.query(`SELECT ${fields} FROM predictions p
      JOIN matches m ON m.id=p.match_id AND m.cycle_number=p.cycle_number
      WHERE p.match_id=$1 AND p.user_id=$2 ORDER BY p.innings,p.over_number`,
      [req.params.id,req.user!.id])
    res.json({predictions:rows})
  })
  router.post('/:id/predictions', authenticate(secret), json({limit:'4kb'}), async (req,res) => {
    const parsed = pick.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({error:'Invalid prediction'})
    const { innings, over, bucket } = parsed.data
    const id = String(req.params.id)
    await enqueue(id,async () => {
      const current = await db.query(`SELECT m.current_innings,m.total_overs,m.cycle_number,m.status,
        (SELECT count(*)::int FROM balls b WHERE b.match_id=m.id AND b.cycle_number=m.cycle_number
          AND b.innings=m.current_innings AND b.is_legal) AS legal,
        EXISTS(SELECT 1 FROM predictions p WHERE p.match_id=m.id AND p.cycle_number=m.cycle_number
          AND p.user_id=$2 AND p.innings=$3 AND p.over_number=$4) AS duplicate
        FROM matches m WHERE m.id=$1`,[id,req.user!.id,innings,over])
      const match = current.rows[0] as {current_innings:number,total_overs:number,cycle_number:number,
        status:string,legal:number,duplicate:boolean} | undefined
      if (!match) return res.status(404).json({error:'Match not found'})
      if (over > match.total_overs) return res.status(400).json({error:'Invalid over'})
      const duplicate = {error:'Prediction already submitted for this over'}
      if (match.duplicate) return res.status(409).json(duplicate)
      // The first legal ball closes the over. Opening extras leave it open.
      if (match.status !== 'live' || innings < match.current_innings ||
          (innings === match.current_innings && match.legal > (over-1)*6)) {
        return res.status(409).json({error:'Prediction window closed'})
      }
      const { rows } = await db.query(`INSERT INTO predictions AS p
        (id,match_id,cycle_number,user_id,innings,over_number,bucket,status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,'pending')
        ON CONFLICT (match_id,cycle_number,user_id,innings,over_number) DO NOTHING
        RETURNING ${fields}`,[crypto.randomUUID(),id,match.cycle_number,req.user!.id,innings,over,bucket])
      if (!rows.length) return res.status(409).json(duplicate)
      res.status(201).json({prediction:rows[0]})
    })
  })
  return router
}

