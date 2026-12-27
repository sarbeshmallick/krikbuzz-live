import type { Delivery, InningsSummary } from '../shared/feed.js'
import { calculate, formatOvers, runRate, type Match } from './cricket.js'
import type { Database } from './db.js'

export const summaryFields = `s.id, s.match_id AS "matchId", s.cycle_number AS "cycleNumber",
  s.innings, s.summary_text AS "summaryText", s.highlights, s.created_at AS "createdAt"`

export function inningsFacts(match:Match, deliveries:Delivery[], innings:number) {
  const balls = deliveries.filter(b=>b.match_id===match.id && b.cycle_number===match.cycle_number && b.innings===innings)
  const target = innings===2 ? match.target : null
  const {score,finished} = calculate({...match,current_innings:innings,target},balls,0)
  const batting = score.batterStats.map(b=>({...b,strikeRate:b.balls ? Math.round(b.runs*10000/b.balls)/100 : 0}))
  const bowling = score.bowlerStats.map(b=>({...b,overs:formatOvers(b.legalBalls),economy:runRate(b.runs,b.legalBalls)}))
  const topScorer = [...batting].sort((a,b)=>b.runs-a.runs)[0] ?? null
  const topWicketTaker = bowling.filter(b=>b.wickets>0).sort((a,b)=>b.wickets-a.wickets)[0] ?? null
  const extrasBreakdown:Record<string,number> = {WD:0,NB:0,B:0,LB:0}
  const fallOfWickets:{player:string,score:number,overs:string,how:string|null}[] = []
  const partnerships:{batters:string[],runs:number,legalBalls:number}[] = []
  const overs:{over:number,runs:number,wickets:number,legalBalls:number}[] = []
  let total=0, legal=0
  for (const b of balls) {
    if (b.extras_runs) {
      const key = b.extra_type ?? 'other'
      extrasBreakdown[key]=(extrasBreakdown[key] ?? 0)+b.extras_runs
    }
    const stand = partnerships[fallOfWickets.length] ??= {batters:[],runs:0,legalBalls:0}
    if (!stand.batters.includes(b.batter)) stand.batters.push(b.batter)
    stand.runs+=b.total_runs
    stand.legalBalls+=Number(b.is_legal)
    total+=b.total_runs
    legal+=Number(b.is_legal)
    const over = overs[b.over_number-1] ??= {over:b.over_number,runs:0,wickets:0,legalBalls:0}
    over.runs+=b.total_runs
    over.legalBalls+=Number(b.is_legal)
    over.wickets+=Number(b.is_wicket)
    if (b.is_wicket) fallOfWickets.push({player:b.dismissed_player ?? b.batter,score:total,overs:formatOvers(legal),how:b.wicket_type})
  }
  const lastSix = balls.slice(-6).map(b=>({
    over:b.over_number,ball:b.ball_in_over,batter:b.batter,bowler:b.bowler,runs:b.total_runs,
    offBat:b.runs_off_bat,extras:b.extras_runs,extra:b.extra_type,wicket:b.wicket_type,legal:b.is_legal
  }))
  const remaining = match.total_overs*6-score.legalBalls
  const needed = target===null ? null : Math.max(0,target-score.runs)
  return {innings,battingTeam:score.battingTeam,bowlingTeam:score.bowlingTeam,finished,
    runs:score.runs,wickets:score.wickets,overs:score.overs,legalBalls:score.legalBalls,runRate:score.runRate,
    target,needed,remaining,requiredRate:needed!==null && !finished ? runRate(needed,remaining) : null,
    batting,bowling,extras:score.extras,extrasBreakdown,lastSix,fallOfWickets,partnerships,
    overTotals:overs,topScorer,topWicketTaker}
}

export type InningsFacts = ReturnType<typeof inningsFacts>
export type FactSheet = NonNullable<Awaited<ReturnType<typeof factSheet>>>

// One PostgreSQL snapshot for both innings and summaries, even across a reset.
export async function factSheet(db:Database,id:string) {
  const {rows} = await db.query(`SELECT m.*,
    COALESCE((SELECT jsonb_agg(to_jsonb(b) - ARRAY['seq','created_at','score','commentary','commentary_source'] ORDER BY b.seq)
      FROM balls b WHERE b.match_id=m.id AND b.cycle_number=m.cycle_number),'[]') AS deliveries,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('innings',s.innings,'summaryText',s.summary_text,
      'highlights',s.highlights) ORDER BY s.innings) FROM innings_summaries s
      WHERE s.match_id=m.id AND s.cycle_number=m.cycle_number),'[]') AS summaries
    FROM matches m WHERE m.id=$1`,[id])
  const m = rows[0] as Match & {deliveries:Delivery[],summaries:Pick<InningsSummary,'innings'|'summaryText'|'highlights'>[]}
  if (!m) return null
  return {title:m.title,cycleNumber:m.cycle_number,status:m.status,currentInnings:m.current_innings,
    totalOvers:m.total_overs,summaries:m.summaries,
    innings:Array.from({length:m.current_innings},(_,i)=>inningsFacts(m,m.deliveries,i+1))}
}
