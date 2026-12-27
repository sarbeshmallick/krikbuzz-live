import type { Delivery, Outcome, Score } from '../shared/feed.js'

export interface Match {
  id: string
  title: string
  team_a: string
  team_b: string
  current_innings: number
  target: number | null
  total_overs: number
  cycle_number: number
  status: string
}

export function formatOvers(legalBalls: number) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`
}

export function runRate(runs: number, legalBalls: number) {
  return legalBalls ? Math.round(runs * 600 / legalBalls) / 100 : 0
}

// Replay strike as well as totals so a restart needs no in-memory player state.
export function calculate(match: Match, balls: Delivery[], lastSeq: number) {
  const first = match.current_innings === 1
  const battingTeam = first ? match.team_a : match.team_b
  const bowlingTeam = first ? match.team_b : match.team_a
  const player = (n: number) => `${battingTeam} ${n}`
  let striker = player(1), partner = player(2)
  let runs = 0, extras = 0, wickets = 0, legalBalls = 0
  const batters = new Map<string, Score['batterStats'][number]>()
  const bowlers = new Map<string, Score['bowlerStats'][number]>()
  function batter(name: string) {
    const stat = batters.get(name) ?? { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false }
    batters.set(name, stat)
    return stat
  }
  for (const b of balls) {
    if (b.match_id !== match.id || b.cycle_number !== match.cycle_number ||
        b.innings !== match.current_innings) continue
    runs += b.total_runs
    extras += b.extras_runs
    const bat = batter(b.batter)
    bat.runs += b.runs_off_bat
    if (b.extra_type !== 'WD') bat.balls++
    if (b.runs_off_bat === 4) bat.fours++
    if (b.runs_off_bat === 6) bat.sixes++
    const bowl = bowlers.get(b.bowler) ?? { name: b.bowler, legalBalls: 0, runs: 0, wickets: 0 }
    bowlers.set(b.bowler, bowl)
    bowl.runs += b.runs_off_bat + (['B','LB'].includes(b.extra_type ?? '') ? 0 : b.extras_runs)
    if (b.is_legal) {
      legalBalls++
      bowl.legalBalls++
    }
    if (b.is_wicket) {
      wickets++
      const dismissed = b.dismissed_player ?? b.batter
      batter(dismissed).out = true
      if (!/^(run[ _-]?out|retired out|obstructing the field)$/i.test(b.wicket_type ?? '')) bowl.wickets++
      if (dismissed === partner) partner = player(wickets + 2)
      else striker = player(wickets + 2)
    }
    const penalty = b.extra_type === 'WD' || b.extra_type === 'NB' ? 1 : 0
    if ((b.total_runs - penalty) % 2) [striker, partner] = [partner, striker]
    if (b.is_legal && legalBalls % 6 === 0) [striker, partner] = [partner, striker]
  }
  const finished = wickets >= 10 || legalBalls >= match.total_overs * 6 ||
    (!first && match.target !== null && runs >= match.target)
  const score: Score = {
    runs, extras, wickets, overs: formatOvers(legalBalls), legalBalls,
    runRate: runRate(runs, legalBalls), innings: match.current_innings,
    currentOver: Math.min(match.total_overs, Math.floor(legalBalls / 6) + 1),
    target: match.target, battingTeam, bowlingTeam,
    batterStats: [...batters.values()], bowlerStats: [...bowlers.values()],
    status: finished && !first ? 'completed' : match.status, lastSeq, cycleNumber: match.cycle_number
  }
  if (!finished) {
    score.striker = striker
    score.nonStriker = partner
    score.currentBowler = `${bowlingTeam} ${11 - (score.currentOver - 1) % 5}`
  }
  return { score, striker, finished }
}

export function delivery(match: Match, state: ReturnType<typeof calculate>, event: Outcome): Delivery {
  const { score, striker } = state
  const extra = event === 'wide' ? 'WD' : event === 'noball' ? 'NB' : null
  const runs = event === 'four' ? 4 : event === 'six' ? 6 : event === 'single' ? 1 : 0
  const wicket = event === 'wicket'
  return {
    match_id: match.id, cycle_number: match.cycle_number, innings: score.innings,
    over_number: score.currentOver, ball_in_over: score.legalBalls % 6 + 1,
    legal_ball_count: score.legalBalls + Number(!extra), is_legal: !extra,
    batter: striker, bowler: score.currentBowler!,
    runs_off_bat: runs, extras_runs: Number(!!extra), extra_type: extra,
    total_runs: runs + Number(!!extra), is_wicket: wicket,
    wicket_type: wicket ? 'bowled' : null, dismissed_player: wicket ? striker : null
  }
}
