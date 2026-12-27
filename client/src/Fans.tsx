import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, Check, Clock3, LockKeyhole, MessagesSquare, Send, Sparkles, Trophy } from 'lucide-react'
import { buckets, type Prediction, type ChatMessage, type Leader } from '../../src/shared/fans.js'
import { Alert, type Account } from './Controls.js'
import { api, base, HttpError, problem, useResource } from './api.js'
import type { LiveState } from './useLive.js'

type Props={live:LiveState,account:Account}
function Leaderboard({live}:{live:LiveState}) {
  const board=useResource<{leaderboard:Leader[]}>(base+'/leaderboard',live.revision+'-'+live.view?.score.cycleNumber)
  const rows=live.board && live.board.cycleNumber===live.view?.score.cycleNumber?live.board.leaderboard:board.data?.leaderboard
  return <section className="panel leaders"><h2><Trophy size={20}/>Leaderboard</h2>
    <Alert message={board.error} retry={board.retry}/>
    {!rows && !board.error && <div className="skeleton h-24"/>}
    {rows && <table><thead><tr><th>Rank</th><th>Fan</th><th>Exact</th><th>Pts</th></tr></thead>
      <tbody>{rows.map(r=><tr key={r.userId}><td>{r.rank}</td><td>{r.name}</td><td>{r.exactHits}</td><td>{r.points}</td></tr>)}</tbody>
    </table>}
    {rows?.length===0 && <p className="empty">Rankings appear after the first scored over.</p>}
  </section>
}

export function nextOpen(s:{status:string,innings:number,legalBalls:number},overs:number,picks:Prediction[]) {
  if (s.status!=='live') return
  for(let innings=s.innings;innings<=2;innings++){
    for(let over=innings===s.innings?Math.ceil(s.legalBalls/6)+1:1;over<=overs;over++){
      if (!picks.some(p=>p.innings===innings && p.over===over)) return {innings,over}
    }
  }
}

export function Predict({account,live}:Props) {
  const {score:s,overs}=live.view!
  const token=account.session?.token
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState('')
  const [refresh,setRefresh]=useState(0)
  const [added,setAdded]=useState<Prediction[]>([])
  const saved=useResource<{predictions:Prediction[]}>(token?base+'/predictions/me':null,
    [s.cycleNumber,s.innings,Math.ceil(s.legalBalls/6),Math.floor(s.legalBalls/6),live.revision,refresh].join('-'),token)
  const picks=[...new Map([...added,...(saved.data?.predictions??[])].filter(p=>p.cycleNumber===s.cycleNumber)
    .map(p=>[p.id,p])).values()].sort((a,b)=>a.innings-b.innings || a.over-b.over)
  const choice=nextOpen(s,overs,picks)
  async function pick(bucket:string) {
    if (!token) return account.login()
    setBusy(bucket);setNotice('')
    try {
      const {prediction}=await api<{prediction:Prediction}>(base+'/predictions',token,{...choice,bucket})
      setAdded(list=>[...list,prediction])
      setNotice('Pick saved for over '+prediction.over+', innings '+prediction.innings+'.')
    } catch(e){
      setNotice(e instanceof HttpError && e.status===409 && e.message.includes('closed') ?
        'That over has locked. Try the next open over.' : problem(e))
    } finally {setBusy('');setRefresh(n=>n+1)}
  }
  return <>
    <section className="panel pad predict">
      <Alert message={saved.error} retry={saved.retry}/>
      {choice ? <>
        <div className="flex items-center justify-between">
          <h2>Predict the over</h2><span className="over-badge">Inn {choice.innings} · Over {choice.over}</span>
        </div>
        <p className="muted mt-2">How many runs, including extras?</p>
        <div className="buckets">{buckets.map(b=><button key={b} disabled={!!busy || live.status!=='LIVE'||!!token&&!saved.data}
          aria-label={'Predict '+b+' runs'} onClick={()=>void pick(b)}>{busy===b?'…':b}<span>runs</span></button>)}</div>
        <p className="lock"><LockKeyhole size={14}/>Locks on the first legal ball</p>
        <div className="rules"><span><b>+10</b> Exact</span><span><b>+3</b> Close</span>
          {!token && <button onClick={account.login}>Sign in to play</button>}</div>
      </> : <p>{s.status==='completed'?'Match complete. New picks open next match.':'All available overs picked.'}</p>}
      <p role="status" className="mt-2 text-sm text-amber-200 empty:hidden">{notice}</p>
      {token && <div className="picks"><h3>My picks</h3>
        {!picks.length && <p className="muted">No picks this match yet.</p>}
        {picks.map(p=><div key={p.id}>Inn {p.innings} · Over {p.over}<b>{p.bucket}</b>
          <span data-points={p.points}>{p.status==='scored'?(p.points===10?'+10 Exact':p.points===3?'+3 Close':'0 pts'):
            p.status==='locked'?'Locked':'Pending'}</span></div>)}
      </div>}
    </section>
    <Leaderboard live={live}/>
  </>
}

export function Chat({account,live}:Props) {
  const [own,setOwn]=useState<ChatMessage[]>([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [text,setText]=useState('')
  const scroller=useRef<HTMLDivElement>(null)
  const stick=useRef(true)
  const token=account.session?.token
  const saved=useResource<{messages:ChatMessage[]}>(base+'/chat',String(live.revision))
  const messages=[...new Map([...(saved.data?.messages??[]),...live.chat,...own].map(m=>[m.id,m])).values()]
    .sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id)).slice(-50)
  useLayoutEffect(()=>{
    const el=scroller.current
    if (el && stick.current) el.scrollTop=el.scrollHeight
  },[messages.at(-1)?.id,saved.data])
  return <section className="panel pad chat">
    <h2><MessagesSquare size={20}/>Fan chat</h2>
    <Alert message={saved.error} retry={saved.retry}/>
    <div className="messages" role="log" aria-label="Match messages" tabIndex={0} ref={scroller}
      onScroll={e=>{const el=e.currentTarget;stick.current=el.scrollHeight-el.scrollTop-el.clientHeight<70}}>
      {!saved.data && !saved.error && <div className="skeleton h-32"/>}
      {saved.data&&!messages.length && <p className="empty">No messages yet. Start the conversation.</p>}
      {messages.map(m=><article key={m.id}>
        <div><b>{m.userName}</b><time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})}</time></div>
        <p>{m.text}</p></article>)}
    </div>
    <Alert message={error}/>
    {!token?<button className="primary w-full" onClick={account.login}>Sign in to chat</button>:
      <form className="composer" onSubmit={async e=>{
        e.preventDefault()
        if(!text.trim()||busy)return
        setBusy(true);setError('')
        try {
          const result=await api<{message:ChatMessage}>(base+'/chat',token,{text})
          stick.current=true
          setOwn(rows=>[...rows.slice(-49),result.message])
          setText('')
        } catch(e){setError(problem(e))}finally{setBusy(false)}
      }}>
        <input aria-label="Chat message" placeholder="Message the fans…" maxLength={300} value={text} readOnly={busy} onChange={e=>setText(e.target.value)}/>
        <button className="primary" aria-label="Send message" disabled={!text.trim()||busy}>{busy?<Clock3/>:<Send/>}</button>
      </form>}
  </section>
}

const sources={llm:'Grounded AI','sql-facts':'Stored Match Facts',refusal:'Out of Scope'}
const suggestions=['Who is the top scorer?','Best bowler so far?', "What's the run rate?",'What is the weather?']
export function Ask() {
  const [question,setQuestion]=useState('')
  const [result,setResult]=useState<{answer:string,source:keyof typeof sources}>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  async function ask(value:string) {
    if (!value.trim()||busy) return
    setBusy(true);setQuestion(value);setResult(undefined);setError('')
    try {setResult(await api(base+'/ask',undefined,{question:value}))}
    catch(e){setError(problem(e))}finally{setBusy(false)}
  }
  return <section className="panel pad ask">
    <h2><Sparkles size={19}/>Ask the match</h2>
    <div className="chips">{suggestions.map(q=><button disabled={busy} key={q} onClick={()=>void ask(q)}>{q}</button>)}</div>
    <form className="composer" onSubmit={e=>{e.preventDefault();void ask(question)}}>
      <input value={question} onChange={e=>setQuestion(e.target.value)} placeholder="Ask about this game…" readOnly={busy} maxLength={500} aria-label="Your match question"/>
      <button className="primary" disabled={busy||!question.trim()}>Ask<ArrowUp size={16}/></button>
    </form>
    <Alert message={error} retry={()=>void ask(question)}/>
    <div role="status">{busy?<div className="skeleton mt-5 h-20" aria-label="Checking match facts"/>:
      result && <div className="answer"><span><Check size={14}/>{sources[result.source]}</span><p>{result.answer}</p></div>}</div>
  </section>
}
