import { useEffect, useRef, useState } from 'react'
import type { Ball, InningsSummary, Score } from '../../src/shared/feed.js'
import type { ChatMessage, Leader } from '../../src/shared/fans.js'
import { api, base } from './api.js'

interface Fixture extends Score { id:string, totalOvers:number }
interface Cache {score:Score, overs:number, balls:Ball[], lastSeq:number}
const key='krikbuzz:demo:v1'
function restore():Cache | undefined {
  try {
    const data=JSON.parse(localStorage.getItem(key) || 'null')
    if (data && Array.isArray(data.balls) && Number.isSafeInteger(data.lastSeq) &&
        data.score?.lastSeq===data.lastSeq && Array.isArray(data.score.batterStats)) return data
  } catch { /* Storage is optional in private browsing. */ }
}

export function useLive() {
  const [view,setView]=useState(restore)
  const lastSeq=useRef(view?.lastSeq ?? 0)
  const cached=useRef(view)
  const [status,setStatus]=useState('RECONNECTING…')
  const [toast,setToast]=useState('')
  const [error,setError]=useState(false)
  const [attempt,retry]=useState(0)
  const [revision,refresh]=useState(0)
  const [summary,setSummary]=useState<InningsSummary>()
  const [chat,setChat]=useState<ChatMessage[]>([])
  const [board,setBoard]=useState<{cycleNumber:number,leaderboard:Leader[]}>()
  const [flash,setFlash]=useState<{seq:number,label:string}>()
  useEffect(()=>{
    let stopped=false, tries=0
    let socket:WebSocket | undefined
    let reconnectTimer:number, watchdog:number, toastTimer:number, persistTimer:number
    const controller=new AbortController()
    function persist() {
      try { if (cached.current) localStorage.setItem(key,JSON.stringify(cached.current)) } catch { /* Keep the in-memory cursor. */ }
    }
    function commit(score:Score,balls:Ball[],overs:number) {
      lastSeq.current=score.lastSeq
      cached.current={score,balls:balls.slice(-200),overs,lastSeq:score.lastSeq}
      setView(cached.current)
      window.clearTimeout(persistTimer)
      persistTimer=window.setTimeout(persist,80)
    }
    function disconnected() {
      if (stopped) return
      clearTimeout(watchdog)
      setStatus('RECONNECTING…')
      setError(true)
      setToast('')
      reconnectTimer=window.setTimeout(connect,Math.min(30000,750*2**tries++))
    }
    async function connect() {
      try {
        // Read the cursor first. A delivery between requests must be replayed
        // through the socket, never skipped by advancing to a newer cursor.
        const response=await api<{matches:Fixture[]}>('/api/matches',undefined,undefined,controller.signal)
        const snapshot=response.matches.find(m=>m.id==='demo')
        if (!snapshot) throw Error('No fixture')
        const history=await api<{balls:Ball[]}>(base+'/balls',undefined,undefined,controller.signal)
        if (stopped) return
        const high=snapshot.lastSeq
        const previous=cached.current
        const resume=previous && lastSeq.current<=high && previous.score.cycleNumber<=snapshot.cycleNumber
        const since=resume ? lastSeq.current : high
        const known=history.balls.filter(b=>b.seq<=since)
        if (since===high) commit(snapshot,known,snapshot.totalOvers)
        else if (previous) commit(previous.score,known.length ? known : previous.balls,snapshot.totalOvers)
        let pending=since<high
        let missed=0
        const count=history.balls.filter(b=>b.seq>since && b.seq<=high).length
        const capped=known.length===0 && history.balls.length===200
        const url=new URL('/ws',location.href)
        url.protocol=location.protocol==='https:'?'wss:':'ws:'
        url.searchParams.set('matchId','demo')
        url.searchParams.set('since',String(since))
        const ws=socket=new WebSocket(url)
        function watch() {
          clearTimeout(watchdog)
          watchdog=window.setTimeout(()=>ws.close(),35000)
        }
        function ready() {
          pending=false
          tries=0
          setBoard(undefined)
          setStatus('LIVE')
          refresh(n=>n+1)
          if (missed) {
            setToast('Caught up · '+missed+' missed '+(missed===1?'ball':'balls')+' replayed')
            clearTimeout(toastTimer)
            toastTimer=window.setTimeout(()=>setToast(''),3500)
          }
        }
        watch()
        ws.onopen=()=>{
          if (stopped) return
          setError(false)
          if (pending) setStatus('CATCHING UP ('+count+(capped?'+':'')+' missed)')
          else ready()
        }
        ws.onmessage=({data})=>{
          if (stopped || !cached.current) return
          watch()
          const event=JSON.parse(data)
          const {balls,score,overs}=cached.current
          if (event.type==='ball') {
            const b:Ball=event
            if (b.seq<=lastSeq.current) return
            if (pending && b.seq<=high) missed++
            const special=b.is_wicket?'Wicket':b.runs_off_bat===4?'Four':b.runs_off_bat===6?'Six':''
            if (!pending && special) setFlash({seq:b.seq,label:special})
            commit(b.seq===high ? snapshot : b.score,[...balls,b],overs)
            if (pending && b.seq>=high) ready()
          } else if (event.type==='commentary') {
            commit(score,balls.map(b=>b.seq===event.seq ?
              {...b,commentary:event.commentary,commentary_source:event.source}:b),overs)
          } else if (event.type==='match_reset') {
            commit(event.score,[],overs)
            setBoard(undefined)
            setSummary(undefined)
          } else if (event.type==='innings_summary') setSummary(event.summary)
          else if (event.type==='chat') setChat(list=>[...list.slice(-49),event.message])
          else if (event.type==='leaderboard_update') setBoard(event)
        }
        ws.onclose=disconnected
        ws.onerror=()=>ws.close()
      } catch { disconnected() }
    }
    function offline() { socket?.close();setStatus('RECONNECTING…');setError(true) }
    function online() { retry(n=>n+1) }
    void connect()
    window.addEventListener('pagehide',persist)
    window.addEventListener('online',online)
    window.addEventListener('offline',offline)
    return ()=>{
      stopped=true
      clearTimeout(reconnectTimer)
      clearTimeout(watchdog)
      clearTimeout(toastTimer)
      clearTimeout(persistTimer)
      controller.abort()
      socket?.close()
      persist()
      window.removeEventListener('pagehide',persist)
      window.removeEventListener('online',online)
      window.removeEventListener('offline',offline)
    }
  },[attempt])
  return {view,status,error,toast,revision,summary,chat,board,flash,retry:()=>retry(n=>n+1)}
}
export type LiveState=ReturnType<typeof useLive>
