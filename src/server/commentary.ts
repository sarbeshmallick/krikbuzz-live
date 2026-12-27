import { z } from 'zod'
import type { Ball, Delivery } from '../shared/feed.js'
import type { Database } from './db.js'
import type { Generate } from './llm.js'
import type { attachHub } from './hub.js'
import { numbersVerified } from './grounding.js'

export function fallbackLine(b:Delivery) {
  const vs = b.bowler+' to '+b.batter
  const alt = (b.over_number + b.ball_in_over) % 2
  const end = b.is_legal && b.legal_ball_count%6===0 ? ' End of over '+b.over_number+'.' : ''
  let line:string
  if (b.is_wicket) line = 'Wicket! '+vs+' — '+(b.dismissed_player ?? b.batter)+' is out ('+(b.wicket_type ?? 'dismissed')+').'
  else if (b.extra_type) {
    const kind = b.extra_type==='WD' ? 'Wide' : b.extra_type==='NB' ? 'No-ball' : b.extra_type
    line = kind+' from '+b.bowler+' to '+b.batter+' — '+b.extras_runs+' extra'+(b.extras_runs===1?'':'s')+
      (b.runs_off_bat ? ' and '+b.runs_off_bat+' off the bat' : '')+'.'+(!b.is_legal?' The legal count stays at '+b.legal_ball_count+'.':'')
  } else if (b.runs_off_bat===6) line = alt ? 'Six! '+b.batter+' clears the rope off '+b.bowler+'.' : vs+' — six runs in one hit!'
  else if (b.runs_off_bat===4) line = alt ? vs+' — four off the bat!' : 'Four! '+b.batter+' takes four from '+b.bowler+'.'
  else if (b.total_runs===1) line = alt ? vs+' — a single.' : b.batter+' takes a single off '+b.bowler+'.'
  else if (b.total_runs) line = vs+' — '+b.total_runs+' runs.'
  else line = alt ? vs+' — no run.' : b.bowler+' keeps '+b.batter+' scoreless with a dot.'
  return ('Over '+b.over_number+' · '+line+end).slice(0,180)
}

export function ballContext(b:Ball) {
  const s = b.score
  return {battingTeam:s.battingTeam,bowlingTeam:s.bowlingTeam,innings:b.innings,
    over:b.over_number,ball:b.ball_in_over,legal:b.is_legal,batter:b.batter,bowler:b.bowler,
    runsOffBat:b.runs_off_bat,extras:b.extras_runs,extraType:b.extra_type,total:b.total_runs,
    wicket:b.is_wicket,wicketType:b.wicket_type,dismissed:b.dismissed_player,
    score:s.runs+'/'+s.wickets,overs:s.overs}
}

const response = z.strictObject({commentary:z.string().min(1).max(180).regex(/^[^\r\n\u2028\u2029]+$/).trim().min(1)})
const prompt = 'Return JSON {"commentary":"one lively line up to 180 characters"}. Use only this delivery. '+
  'Include the exact batter and bowler names and the outcome. No invented shot, fielding, history or milestones. '+
  'Use words for four or six. Do not add other statistics.'

function validLine(text:string,b:Ball) {
  if (!numbersVerified(text,ballContext(b)) || !text.includes(b.batter) || !text.includes(b.bowler)) return false
  const result = text.replaceAll(b.batter,'').replaceAll(b.bowler,'')
  const expected = b.is_wicket ? /\b(wicket|out|bowled)\b/i :
    b.runs_off_bat===6 ? /\b(six|6)\b/i : b.runs_off_bat===4 ? /\b(four|4)\b/i :
    b.extra_type==='WD' ? /\bwide\b/i : b.extra_type==='NB' ? /no[- ]?ball/i :
    b.total_runs===1 ? /\b(single|one)\b/i : /\b(dot|no run)\b/i
  return expected.test(result) && !/\b(century|fifty|record|hat.trick|fastest|mph|kmh)\b/i.test(result) &&
    (b.is_wicket || !/\b(wicket|dismissed|out)\b/i.test(result)) &&
    (b.runs_off_bat===6 || !/\bsix\b/i.test(result)) && (b.runs_off_bat===4 || !/\bfour\b/i.test(result))
}

export function commentaryQueue(db:Database, generate:Generate, broadcast:ReturnType<typeof attachHub>) {
  const pending:{ball:Ball,at:number,priority:number}[] = []
  let running = false
  let stopped = false
  async function upgrade(b:Ball) {
    const result = await generate(prompt,JSON.stringify(ballContext(b)),response,
      {commentary:true,maxOutputTokens:120,totalMs:4500})
    if (stopped || !result || !validLine(result.commentary,b)) return
    const {rows} = await db.query(`UPDATE balls SET commentary=$1, commentary_source='llm'
      WHERE match_id=$2 AND seq=$3 AND commentary_source='grounded-fallback' RETURNING seq`,
      [result.commentary,b.match_id,b.seq])
    if (rows.length) broadcast(b.match_id,{type:'commentary',seq:b.seq,commentary:result.commentary,source:'llm'})
  }
  async function drain() {
    try {
      while (!stopped && pending.length) {
        const item = pending.shift()!
        if (Date.now()-item.at > 9000) continue
        try { await upgrade(item.ball) }
        catch { console.error('Commentary upgrade failed') }
      }
    } finally { running=false }
  }
  function enqueue(ball:Ball) {
    const priority = ball.is_wicket ? 3 : [4,6].includes(ball.runs_off_bat) ? 2 :
      ball.is_legal && ball.legal_ball_count%6===0 ? 1 : 0
    if (!priority || stopped) return
    pending.unshift({ball,priority,at:Date.now()})
    pending.sort((a,b)=>b.priority-a.priority || b.at-a.at)
    if (pending.length>6) pending.pop()
    if (!running) {
      running=true
      setImmediate(()=>void drain().catch(()=>console.error('Commentary worker failed')))
    }
  }
  return {enqueue,stop(){stopped=true;pending.length=0}}
}
