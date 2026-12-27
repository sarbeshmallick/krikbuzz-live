import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Ball, Score } from '../../src/shared/feed.js'
import './style.css'

function useDemo() {
  const [score, setScore] = useState<Score>()
  const [recent, setRecent] = useState<Ball[]>([])
  const [online, setOnline] = useState(false)
  const [overs, setOvers] = useState(5)
  useEffect(() => {
    let stopped = false
    let socket: WebSocket | undefined
    let timer: number
    function retry() {
      setOnline(false)
      if (!stopped) timer = window.setTimeout(connect, 1500)
    }
    async function connect() {
      try {
        const response = await fetch('/api/matches', { cache:'no-store' })
        const match = (await response.json()).matches.find((m: {id:string}) => m.id === 'demo')
        const feed = await fetch('/api/matches/demo/balls', { cache:'no-store' })
        const { balls } = await feed.json() as {balls:Ball[]}
        if (stopped) return
        let cursor = match.lastSeq
        setOvers(match.totalOvers)
        setScore(match)
        setRecent(balls.filter(b => b.seq <= cursor).slice(-12))
        const url = new URL('/ws',location.href)
        url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
        url.searchParams.set('matchId','demo')
        url.searchParams.set('since',String(cursor))
        socket = new WebSocket(url)
        socket.onopen = () => setOnline(true)
        socket.onclose = retry
        socket.onmessage = ({data}) => {
          const event = JSON.parse(data)
          if (event.type === 'ball' && event.seq > cursor) {
            cursor = event.seq
            setScore(event.score)
            setRecent(list => [...list.slice(-11), event])
          } else if (event.type === 'match_reset') {
            setScore(event.score)
            setRecent([])
          }
        }
      } catch { retry() }
    }
    void connect()
    return () => {
      stopped = true
      window.clearTimeout(timer)
      socket?.close()
    }
  }, [])
  return { score, online, overs, recent }
}

function Stats({ title, labels, rows }: {
  title:string, labels:string[], rows:(string | number)[][]
}) {
  return <table className="mt-6 w-full text-right text-sm tabular-nums">
    <thead className="text-teal-100/75">
      <tr><th className="text-left text-base text-white">{title}</th>
        {labels.map(label => <th className="w-10" key={label}>{label}</th>)}</tr>
    </thead>
    <tbody>{rows.map(([name,...values]) => <tr key={name} className="border-b border-white/10">
      <td className="py-3 text-left">{name}</td>
      {values.map((value,i) => <td key={labels[i]}>{value}</td>)}
    </tr>)}</tbody>
  </table>
}

function MatchCentre() {
  const {score:s,online,overs,recent} = useDemo()
  const balls = recent.filter(b => b.cycle_number === s?.cycleNumber && b.innings === s.innings)
  const remaining = s ? overs*6-s.legalBalls : 0
  return <main className="mx-auto min-h-dvh max-w-xl px-5 py-8">
    <header className="flex items-center justify-between">
      <h1 className="text-2xl font-black italic tracking-tight">Krikbuzz <span className="text-lime-300">Live</span></h1>
      <p role="status" className="text-sm text-teal-100">{online ? '● Connected' : 'Connecting…'}</p>
    </header>
    {s && <>
      <section className="mt-8 rounded-3xl border border-white/15 bg-white/5 p-5">
        <p className="text-xs font-bold uppercase tracking-widest text-lime-300">
          Demo {s.cycleNumber} · Innings {s.innings} · {overs} overs
        </p>
        <h2 className="mt-5 font-bold">{s.battingTeam} vs {s.bowlingTeam}</h2>
        <p aria-live="polite" className="my-2 text-5xl font-black tabular-nums">
          {s.runs}/{s.wickets} <span className="text-xl font-medium text-teal-100">{s.overs} ov</span>
        </p>
        <p className="text-sm text-teal-100">Run rate {s.runRate.toFixed(2)} · Extras {s.extras}</p>
        {s.target !== null && <p className="mt-4 text-sm font-semibold">
          {s.status === 'completed' ? s.runs >= s.target ? s.battingTeam+' won' :
            s.runs === s.target-1 ? 'Match tied' : s.bowlingTeam+' won' :
            'Target '+s.target+' · Need '+(s.target-s.runs)+' from '+remaining+' balls'}
        </p>}
      </section>
      <h3 className="mt-6 text-sm font-bold">Recent balls</h3>
      <div className="mt-3 flex flex-wrap gap-2">
        {balls.length === 0 && <p className="text-sm text-teal-100">Waiting for the first delivery</p>}
        {balls.map(b => <span key={b.seq} className={'grid size-8 place-items-center rounded-full text-xs font-bold '+
          (b.is_wicket ? 'bg-red-400 text-black' : b.runs_off_bat >= 4 ? 'bg-lime-300 text-black' : 'bg-white/10')}>
          {b.is_wicket ? 'W' : b.extra_type ?? b.total_runs}
        </span>)}
      </div>
      <Stats title="Batting" labels={['R','B','4s','6s']}
        rows={s.batterStats.map(b=>[b.name+(b.out?' · out':''),b.runs,b.balls,b.fours,b.sixes])}/>
      <Stats title="Bowling" labels={['Balls','R','W']}
        rows={s.bowlerStats.map(b=>[b.name,b.legalBalls,b.runs,b.wickets])}/>
    </>}
  </main>
}

createRoot(document.getElementById('root')!).render(<MatchCentre />)
