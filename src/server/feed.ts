import type { Ball, Delivery, Score } from '../shared/feed.js'
import type { Database } from './db.js'
import { calculate, type Match } from './cricket.js'
import type { overResult } from './predictions.js'
import { fallbackLine } from './commentary.js'

export function sequence(value: unknown) {
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0) throw Error('Unsafe sequence')
  return n
}

type State = Match & { deliveries: Delivery[], cursor: string }
export async function states(db: Database, id?: string) {
  const { rows } = await db.query(`
    SELECT m.*, COALESCE((SELECT max(seq) FROM balls WHERE match_id=m.id),0) AS cursor,
      COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'score' - 'seq' ORDER BY b.seq)
        FROM balls b WHERE b.match_id=m.id AND b.cycle_number=m.cycle_number
        AND b.innings=m.current_innings),'[]') AS deliveries
    FROM matches m WHERE ($1::text IS NULL OR m.id=$1) ORDER BY m.id`, [id ?? null])
  return rows as State[]
}

type Stored = Omit<Ball,'type'|'seq'|'created_at'> & { seq: string, created_at: Date | string }
function message(row: Stored): Ball {
  const seq = sequence(row.seq)
  return { ...row, type:'ball', seq, created_at: new Date(row.created_at).toISOString(),
    score: { ...row.score, lastSeq: seq } }
}

export async function history(db: Database, id: string, since?: number, replay = false) {
  const latest = since === undefined
  const { rows } = await db.query(`SELECT * FROM balls WHERE match_id=$1 AND seq > $2
    ORDER BY seq ${latest ? 'DESC LIMIT 200' : replay ? 'ASC' : 'ASC LIMIT 1000'}`,
    [id, String(since ?? 0)])
  if (latest) rows.reverse()
  const stored = rows as Stored[]
  // Support deliveries imported without a snapshot.
  if (stored.some(b => !b.score)) {
    const [match] = await states(db,id)
    const all = (await db.query('SELECT * FROM balls WHERE match_id=$1 ORDER BY seq',[id])).rows as Stored[]
    for (const b of stored) {
      if (b.score) continue
      const cycle = all.filter(x => x.cycle_number === b.cycle_number && sequence(x.seq) <= sequence(b.seq))
      const target = b.innings === 1 ? null : 1 + cycle.reduce((s,x) => s + (x.innings === 1 ? x.total_runs : 0),0)
      b.score = calculate({ ...match, status:'live', cycle_number:b.cycle_number,
        current_innings:b.innings, target }, cycle, sequence(b.seq)).score
    }
  }
  return stored.map(message)
}

// The delivery and innings transition commit together, including on an admin step.
export async function save(db: Database, ball: Delivery, score: Score, changeEnds: boolean,
  resultForOver: ReturnType<typeof overResult>) {
  const fields = Object.keys(ball)
  const params = Object.values(ball)
  const result = await db.query(`
    WITH advanced AS (
      UPDATE matches SET current_innings=$1, target=$2, status=$3
      WHERE id=$4 AND cycle_number=$5 AND current_innings=$6 AND status='live'
      RETURNING id
    ), picks AS (
      UPDATE predictions SET
        status=CASE WHEN $8::jsonb IS NULL THEN 'locked' ELSE 'scored' END,
        actual_runs=($8::jsonb->>'runs')::int,
        points=COALESCE(($8::jsonb->'points'->>bucket)::int,0)
      WHERE match_id IN (SELECT id FROM advanced) AND cycle_number=$5 AND innings=$6
        AND over_number=$9 AND status<>'scored' AND $10::boolean
    )
    INSERT INTO balls (score,commentary,commentary_source,${fields.join(',')})
    SELECT $7::jsonb - 'lastSeq',$11,'grounded-fallback',${fields.map((_, i) => '$' + (i+12)).join(',')} FROM advanced
    RETURNING *`, [
      String(changeEnds ? 2 : score.innings), changeEnds ? String(score.runs + 1) :
        score.target === null ? null : String(score.target), score.status,
      ball.match_id, String(ball.cycle_number), String(ball.innings), score, resultForOver,
      ball.over_number, ball.is_legal && [1,6].includes(ball.ball_in_over), fallbackLine(ball), ...params
    ])
  return message(result.rows[0] as Stored)
}

export async function reset(db: Database, id: string, retention: number) {
  const result = await db.query(`WITH restarted AS (
      UPDATE matches SET cycle_number=cycle_number+1, current_innings=1, target=NULL, status='live'
      WHERE id=$1 AND status='completed' RETURNING *
    ), pruned AS (
      DELETE FROM balls WHERE match_id='demo' AND match_id IN (SELECT id FROM restarted)
        AND seq IN (SELECT seq FROM balls WHERE match_id='demo' ORDER BY seq DESC OFFSET $2)
    ), trimmed AS (
      DELETE FROM chat_messages WHERE id IN (
        SELECT id FROM (SELECT id, row_number() OVER (PARTITION BY match_id ORDER BY created_at DESC,id DESC) AS n
        FROM chat_messages) ranked WHERE n>500)
    )
    SELECT restarted.*, (SELECT max(seq) FROM balls WHERE match_id=$1) AS cursor FROM restarted`,
    [id,String(retention)])
  const match = result.rows[0] as State | undefined
  if (match) return calculate(match, [], sequence(match.cursor)).score
}

