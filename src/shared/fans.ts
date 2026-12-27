export const buckets = ['0-5','6-10','11+'] as const
export type Bucket = typeof buckets[number]

export interface Prediction {
  id: string
  cycleNumber: number
  innings: number
  over: number
  bucket: Bucket
  status: 'pending' | 'locked' | 'scored'
  actualRuns: number | null
  points: number
}

export interface Leader {
  rank: number
  userId: string
  name: string
  points: number
  exactHits: number
  closeHits: number
  totalScored: number
}

export interface ChatMessage {
  id: string
  userId: string
  userName: string
  text: string
  createdAt: string
}
