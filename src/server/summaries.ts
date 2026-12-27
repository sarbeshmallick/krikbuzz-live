import { Router } from 'express'
import { z } from 'zod'
import type { Ball, Delivery } from '../shared/feed.js'
import type { Match } from './cricket.js'
import type { Database } from './db.js'
import type { Generate } from './llm.js'
import type { attachHub } from './hub.js'
import { inningsFacts, summaryFields, type InningsFacts } from './facts.js'
import { scoreLine, topLine, bowlingLine, extrasLine } from './ask.js'
import { verifiedText } from './grounding.js'

const schema = z.strictObject({
  summary:z.string().trim().min(1).max(600),
  highlights:z.array(z.string().trim().min(1).max(300)).length(3)
})
const prompt = 'Write a grounded cricket recap using only the supplied innings. Return JSON '+
  '{"summary":"...","highlights":["...","...","..."]}. In summary, use the score followed by one '+
  'of the conclusions verbatim separated by " | ". Choose exactly three distinct highlights verbatim '+
  'from the options, in order of significance. Do not add details.'

export function recapOptions(f:InningsFacts) {
  const best = [...f.overTotals].sort((a,b)=>b.runs-a.runs)[0]
  const stand = [...f.partnerships].sort((a,b)=>b.runs-a.runs)[0]
  const options = [topLine(f)]
  if (f.topWicketTaker) options.push(bowlingLine(f))
  if (best) options.push('Over '+best.over+' brought '+best.runs+' run'+(best.runs===1?'':'s')+
    ' and '+best.wickets+' wicket'+(best.wickets===1?'':'s')+'.')
  options.push(extrasLine(f))
  if (stand) options.push('The highest partnership was '+stand.runs+' runs from '+stand.legalBalls+' legal balls.')
  const conclusions = [f.innings===1 ? f.bowlingTeam+' need '+(f.runs+1)+' to win.' :
    f.target!==null && f.runs>=f.target ? f.battingTeam+' completed the chase.' :
    f.target!==null && f.runs===f.target-1 ? 'The match ended in a tie.' : f.bowlingTeam+' defended the target.']
  conclusions.push('The innings run rate was '+f.runRate+'.')
  return {score:scoreLine(f),conclusions,options}
}

export function summaries(db:Database,generate:Generate,broadcast:ReturnType<typeof attachHub>) {
  const router=Router()
  router.get('/:id/summaries',async(req,res)=>{
    const cycle=z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().positive().max(2147483647))
      .optional().safeParse(req.query.cycleNumber)
    if (!cycle.success) return res.status(400).json({error:'Invalid cycle number'})
    const {rows}=await db.query(`SELECT ${summaryFields} FROM innings_summaries s JOIN matches m ON s.match_id=m.id
      WHERE m.id=$1 AND s.cycle_number=COALESCE($2::int,m.cycle_number) ORDER BY s.innings`,[req.params.id,cycle.data??null])
    res.json({summaries:rows})
  })

  async function generateSummary(match:Match,balls:Delivery[],last:Ball) {
    // Captured rows came from the initial SELECT and the committed INSERTs in this batch.
    const facts=inningsFacts(match,balls,last.innings)
    const {score,conclusions,options}=recapOptions(facts)
    const result=await generate(prompt,JSON.stringify({facts,score,conclusions,options}),schema,{totalMs:4000,maxOutputTokens:320})
    const valid=result && conclusions.some(c=>result.summary===score+' | '+c) &&
      new Set(result.highlights).size===3 && result.highlights.every(h=>options.includes(h) && verifiedText(h,options))
    const text=valid ? result.summary.replace(' | ',' ') : score+' '+conclusions[0]
    const highlights=valid ? result.highlights : options.slice(0,3)
    const {rows}=await db.query(`INSERT INTO innings_summaries AS s
      (id,match_id,cycle_number,innings,summary_text,highlights) VALUES ($1,$2,$3,$4,$5,$6::text::jsonb)
      ON CONFLICT(match_id,cycle_number,innings) DO NOTHING RETURNING ${summaryFields}`,
      [crypto.randomUUID(),last.match_id,last.cycle_number,last.innings,text,JSON.stringify(highlights)])
    if (rows.length) broadcast(last.match_id,{type:'innings_summary',summary:rows[0]})
  }

  function enqueue(match:Match,balls:Delivery[],last:Ball) {
    const snapshot={...match}
    setImmediate(()=>void generateSummary(snapshot,balls,last).catch(()=>console.error('Innings summary failed')))
  }
  return {router,enqueue}
}
