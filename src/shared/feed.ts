export const events = ['four','six','wicket','wide','noball','dot','single'] as const
export type Outcome = typeof events[number]

export interface Score {
  runs: number
  extras: number
  wickets: number
  overs: string
  legalBalls: number
  runRate: number
  innings: number
  currentOver: number
  target: number | null
  battingTeam: string
  bowlingTeam: string
  striker?: string
  nonStriker?: string
  currentBowler?: string
  batterStats: { name: string, runs: number, balls: number, fours: number, sixes: number, out: boolean }[]
  bowlerStats: { name: string, legalBalls: number, runs: number, wickets: number }[]
  status: string
  lastSeq: number
  cycleNumber: number
}

export interface Delivery {
  match_id: string
  cycle_number: number
  innings: number
  over_number: number
  ball_in_over: number
  legal_ball_count: number
  is_legal: boolean
  batter: string
  bowler: string
  runs_off_bat: number
  extras_runs: number
  extra_type: string | null
  total_runs: number
  is_wicket: boolean
  wicket_type: string | null
  dismissed_player: string | null
}

export interface Ball extends Delivery {
  type: 'ball'
  seq: number
  created_at: string
  commentary: string | null
  commentary_source: string | null
  score: Score
}
export interface InningsSummary {
  id: string
  matchId: string
  cycleNumber: number
  innings: number
  summaryText: string
  highlights: string[]
  createdAt: string
}

export type Notice = {
  type: 'commentary'
  seq: number
  commentary: string
  source: 'llm'
} | {
  type: 'chat' | 'prediction_update' | 'leaderboard_update' | 'innings_summary' | 'match_reset' | 'match_end'
  seq?: never
  [key: string]: unknown
}
