import { useState } from 'react'
import { ArrowRight, ChevronDown, ChevronRight, Radio, Sparkles, Trophy } from 'lucide-react'
import type { Ball, InningsSummary, Score } from '../../src/shared/feed.js'
import type { LiveState } from './useLive.js'
import { base, useResource } from './api.js'
import { Alert, Modal } from './Controls.js'

export function Mark({small=false}:{small?:boolean}) {
  return <svg aria-hidden="true" width={small?20:44} height={small?20:36} viewBox={small?'14 1 34 34':'0 0 48 36'} fill="none">
    {!small && <path d="M1 17h10M7 10h7M4 24h8" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/>}
    <circle cx="31" cy="18" r="16" fill="currentColor"/>
    <path d="M19 7Q35 10 42 30M21 4Q38 8 45 27" stroke="#0b1824" strokeWidth="1.8"/>
    <path d="M16 10Q30 12 38 33" stroke="#0b1824" strokeDasharray="2 2" strokeWidth="1.4"/>
  </svg>
}

function Flag({team}:{team:string}) {
  return <svg aria-hidden="true" width="32" height="22" viewBox="0 0 32 22" className="rounded-sm">
    {team==='IND'?<>
      <path fill="#ff983d" d="M0 0h32v8H0z"/><path fill="white" d="M0 7h32v8H0z"/>
      <path fill="#16934d" d="M0 15h32v7H0z"/>
      <circle cx="16" cy="11" r="3" fill="none" stroke="#253694"/>
      {Array.from({length:12},(_,i)=><path key={i} d="M16 8v6" stroke="#253694" strokeWidth=".24" transform={'rotate('+i*15+' 16 11)'}/>)}
    </>:<>
      <path fill="#123485" d="M0 0h32v22H0z"/>
      <path d="M0 0l16 10M0 10L16 0M8 0v10M0 5h16" stroke="white" strokeWidth="2.5"/>
      <path d="M0 0l16 10M0 10L16 0" stroke="#da273e" strokeWidth=".8"/>
      <path d="M8 0v10M0 5h16" stroke="#da273e" strokeWidth="1.7"/>
      {[[8,16,3],[24,4,1.5],[20,10,1.4],[29,8,1.4],[26,12,.9],[24,18,1.6]].map(([x,y,r])=>
        <path fill="white" key={y} transform={'translate('+x+' '+y+') scale('+r+')'} d="M0-1 .25-.4 .95-.3 .45.15 .6.9 0 .5-.6.9-.45.15-.95-.3-.25-.4Z"/>)}
    </>}
  </svg>
}

export function eventName(b:Ball) {
  return b.is_wicket?'W':b.extra_type || String(b.total_runs)
}

function Pill({ball}:{ball?:Ball}) {
  const label=ball?eventName(ball):''
  return <span className="delivery" data-event={label} aria-label={label==='W'?'Wicket':label==='WD'?'Wide':label==='NB'?'No-ball':label+' runs'}>{label}</span>
}

function Scorecard({s,close}:{s:Score,close:()=>void}) {
  return <Modal title={'Innings '+s.innings+' scorecard'} close={close}>
    <table><thead><tr>{['Batting','R','B','4s','6s'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{s.batterStats.map(b=><tr key={b.name}><td>{b.name} {b.out?'(out)':''}</td>
        <td>{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td></tr>)}</tbody></table>
    <p className="my-4 text-sm">Extras {s.extras}</p>
    <table><thead><tr>{['Bowling','Balls','R','W'].map(h=><th key={h}>{h}</th>)}</tr></thead>
      <tbody>{s.bowlerStats.map(b=><tr key={b.name}><td>{b.name}</td>
        <td>{b.legalBalls}</td><td>{b.runs}</td><td>{b.wickets}</td></tr>)}</tbody></table>
  </Modal>
}

export function Scoreboard({live}:{live:LiveState}) {
  const [show,setShow]=useState(false)
  const {view,flash}=live
  if (!view) return <div className="skeleton h-48" aria-label="Loading scoreboard"/>
  const {score:s,balls,overs}=view
  const recent=balls.filter(b=>b.cycle_number===s.cycleNumber && b.innings===s.innings).slice(-6)
  const active=s.batterStats.filter(b=>!b.out)
  const pair=s.striker?[s.striker,s.nonStriker]:active.map(b=>b.name).slice(0,2)
  const bowler=s.currentBowler ?? recent.at(-1)?.bowler
  const bowling=s.bowlerStats.find(b=>b.name===bowler)
  const last=recent.at(-1)
  const chase=s.target===null?'':s.status==='completed'?
    (s.runs>=s.target?s.battingTeam+' won':s.runs===s.target-1?'Match tied':s.bowlingTeam+' won'):
    s.battingTeam+' need '+(s.target-s.runs)+' from '+(overs*6-s.legalBalls)+' balls'
  const event=last?.is_wicket?'Wicket!':last?.runs_off_bat===4?'Four!':last?.runs_off_bat===6?'Six!':''
  return <section aria-label="Live scoreboard" className="scoreboard tabular-nums">
    <div className="sr-only" aria-live="polite" aria-atomic="true">{event} {s.battingTeam} {s.runs} for {s.wickets} in {s.overs} overs. {chase}</div>
    <div className="stadium">
      {flash && <div key={flash.seq} className={'flash '+flash.label} aria-hidden="true"/>}
      <div className="team flex items-center gap-2.5"><Flag team={s.battingTeam}/><b>{s.battingTeam}</b>
        <span>{s.innings===1?'1st':'2nd'} innings</span></div>
      <div className="digits flex items-center">
        <strong>{s.runs}<span>/</span>{s.wickets}</strong>
        <div><small>Overs</small>{s.overs}<em> / {overs}.0</em></div>
        <div><small>CRR</small>{s.runRate.toFixed(2)}</div>
        {s.target!==null && <div><small>Target</small>{s.target}</div>}
      </div>
      {chase && <p className="equation">{chase}</p>}
      <div className="recent flex items-center gap-2" aria-label="Last six deliveries">
        <small>Last 6</small>
        {Array.from({length:6},(_,i)=><Pill key={i} ball={recent[i]}/>)}
      </div>
    </div>
    <button className="players" aria-label="Open full scorecard" onClick={()=>setShow(true)}>
      <span className="player-label"><svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="m17 3 2-2 4 4-2 2-1-1-4 4 1 2-10 10-5-5 10-10 2 1 4-4z"/></svg>Batting</span>
      {pair.map((name,i)=>{
        const b=s.batterStats.find(b=>b.name===name)
        return <span className="person" key={name}>{name}{i===0 && s.striker && <i>*</i>}
          <span><b>{b?.runs??0}</b> ({b?.balls??0})</span></span>
      })}
      <span className="player-label bowler"><Mark small/>Bowling</span>
      <span className="person">{bowler??'—'}<span><b>{bowling?.wickets??0}-{bowling?.runs??0}</b> ({Math.floor((bowling?.legalBalls??0)/6)}.{(bowling?.legalBalls??0)%6})</span></span>
      <ChevronRight size={17}/>
    </button>
    {show && <Scorecard s={s} close={()=>setShow(false)}/>}
  </section>
}

export function Feed({live}:{live:LiveState}) {
  const [filter,setFilter]=useState('All balls')
  const {view,summary,revision}=live
  const cycle=view?.score.cycleNumber
  const saved=useResource<{summaries:InningsSummary[]}>(cycle?base+'/summaries?cycleNumber='+cycle:null,
    String(revision)+summary?.id)
  if (!view) return <div className="skeleton h-96"/>
  const recaps=new Map(saved.data?.summaries.filter(s=>s.cycleNumber===cycle).map(s=>[s.innings,s]))
  if (summary && summary.cycleNumber===cycle) recaps.set(summary.innings,summary)
  const balls=view.balls.filter(b=>b.cycle_number===cycle && (filter==='All balls' ||
    (filter==='Wickets'?b.is_wicket:[4,6].includes(b.runs_off_bat)))).reverse()
  return <section className="panel feed">
    <div className="panel-head"><h2><Radio/>Live feed</h2>
      <label className="filter"><select value={filter} onChange={e=>setFilter(e.target.value)} aria-label="Filter deliveries">
        <option>All balls</option><option>Boundaries</option><option>Wickets</option>
      </select><ChevronDown size={15}/></label>
    </div>
    <Alert message={saved.error} retry={saved.retry}/>
    {[...recaps.values()].reverse().map(r=><article className="recap" key={r.id}>
      <h3><Trophy size={16}/>Innings {r.innings} summary</h3><b>{r.summaryText}</b>
      <ul>{r.highlights.map(h=><li key={h}>{h}</li>)}</ul></article>)}
    {!balls.length && <p className="empty">{filter==='All balls'?'Waiting for the first delivery…':'No '+filter.toLowerCase()+' yet.'}</p>}
    <ol>{balls.map(b=><li key={b.seq} className="feed-row">
      <div className="stamp tabular-nums">{b.over_number-1}.{b.ball_in_over}<span>#{b.seq}</span></div>
      <Pill ball={b}/>
      <div className="min-w-0">
        <div className="matchup">{b.batter}<ArrowRight size={14}/>{b.bowler}
          {b.commentary_source==='llm'?<span className="source ai"><Sparkles size={11}/>AI</span>:<span className="source">Live</span>}
        </div>
        <p>{b.commentary || (b.is_wicket?'Wicket':b.total_runs+' runs')}</p>
      </div>
    </li>)}</ol>
  </section>
}
