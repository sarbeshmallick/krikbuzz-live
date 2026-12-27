import { WebSocket, type WebSocketServer } from 'ws'
import { z } from 'zod'
import type { Ball, Notice } from '../shared/feed.js'
import type { Database } from './db.js'
import { history } from './feed.js'

export const cursor = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative())

type Peer = { socket: WebSocket, maxSentSeq: number, pendingLiveQueue: string[] }
type Room = { replaying: Set<Peer>, live: Set<Peer> }

function send(peer: Peer, json: string, seq?: number) {
  if (peer.socket.readyState !== WebSocket.OPEN) return
  if (seq !== undefined) {
    if (seq <= peer.maxSentSeq) return
    peer.maxSentSeq = seq
  }
  peer.socket.send(json)
}

export function attachHub(sockets: WebSocketServer, db: Database) {
  const rooms = new Map<string, Room>()
  const awaitingPong = new WeakSet<WebSocket>()
  const timer = setInterval(() => {
    for (const socket of sockets.clients) {
      if (awaitingPong.has(socket)) socket.terminate()
      else if (socket.readyState === WebSocket.OPEN) {
        awaitingPong.add(socket)
        socket.ping()
      }
    }
  }, 25000)
  timer.unref()
  sockets.once('close', () => clearInterval(timer))

  sockets.on('connection', async (socket, req) => {
    socket.on('error', () => socket.terminate())
    socket.on('pong', () => awaitingPong.delete(socket))
    const params = new URLSearchParams(req.url?.split('?')[1])
    const id = params.get('matchId') || 'demo'
    const since = cursor.safeParse(params.get('since') ?? '0')
    if (!since.success) return socket.close(1008,'Invalid cursor')
    const room: Room = rooms.get(id) ?? { replaying:new Set(), live:new Set() }
    rooms.set(id, room)
    const peer: Peer = { socket, maxSentSeq: since.data, pendingLiveQueue: [] }
    room.replaying.add(peer)
    socket.once('close', () => {
      room.live.delete(peer)
      room.replaying.delete(peer)
      if (!room.live.size && !room.replaying.size) rooms.delete(id)
    })
    try {
      const missed = await history(db,id,since.data,true)
      if (socket.readyState !== WebSocket.OPEN) return
      for (const b of missed) send(peer, JSON.stringify(b), b.seq)
      // No await between draining the queue and joining live broadcasts.
      const queue = peer.pendingLiveQueue.map(json => {
        const event: Ball | Notice = JSON.parse(json)
        return { json, seq: event.type === 'ball' ? event.seq : undefined }
      })
      const balls = queue.filter(item => item.seq !== undefined).sort((a,b) => a.seq! - b.seq!)
      let next = 0
      for (const item of queue) {
        const frame = item.seq === undefined ? item : balls[next++]
        send(peer, frame.json, frame.seq)
      }
      peer.pendingLiveQueue.length = 0
      room.replaying.delete(peer)
      room.live.add(peer)
    } catch {
      socket.close(1011,'Replay failed')
    }
  })

  return function broadcast(id: string, event: Ball | Notice) {
    const room = rooms.get(id)
    if (!room) return
    const json = JSON.stringify(event)
    for (const peer of room.live) send(peer,json,event.type === 'ball' ? event.seq : undefined)
    for (const peer of room.replaying) peer.pendingLiveQueue.push(json)
  }
}

