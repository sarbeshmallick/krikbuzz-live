import { once } from 'node:events'
import { WebSocket } from 'ws'
import { it, expect } from 'vitest'
import { createService } from '../src/server/http.js'

it('accepts raw ws connections on the HTTP port', async () => {
  const { server, sockets } = createService({ query: async () => ({ rows: [] }) }, 'test')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('Missing port')
  const client = new WebSocket(`ws://127.0.0.1:${address.port}/ws`)
  try {
    await once(client, 'open')
    expect(sockets.clients.size).toBe(1)
    client.ping()
    await once(client, 'pong')
  } finally {
    client.terminate()
    sockets.close()
    server.close()
  }
})

import type { Ball } from '../src/shared/feed.js'
import { calculate, delivery } from '../src/server/cricket.js'

function frame(seq:number): Ball {
  const m = { id:'demo',title:'Demo',team_a:'IND',team_b:'AUS',total_overs:5,
    cycle_number:1,current_innings:1,target:null,status:'live' }
  const b = delivery(m,calculate(m,[],0),'dot')
  return { ...b, seq, type:'ball', created_at:new Date().toISOString(), commentary:null,
    commentary_source:null, score:calculate(m,[b],seq).score }
}

it('queues during replay and filters duplicate and out-of-order overlapping deliveries', async () => {
  let release!: (rows: { rows: unknown[] }) => void
  const delayed = new Promise<{ rows: unknown[] }>(resolve => { release = resolve })
  const { server, sockets, broadcast } = createService({query:()=>delayed},'test')
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const addr = server.address()
  if (!addr || typeof addr==='string') throw Error()
  const client = new WebSocket(`ws://127.0.0.1:${addr.port}/ws?matchId=demo&since=1`)
  const received: (number|string)[] = []
  const done = new Promise<void>(resolve => client.on('message', data => {
    const event = JSON.parse(data.toString())
    received.push(event.type==='ball' ? event.seq : event.type)
    if (event.type==='match_end') resolve()
  }))
  try {
    await once(client,'open')
    broadcast('other',frame(99))
    for (const seq of [3,5,4,4]) broadcast('demo',frame(seq))
    broadcast('demo',{type:'commentary',seq:3,commentary:'Earlier ball',source:'llm'})
    broadcast('demo',{type:'match_end'})
    release({rows:[2,3].map(seq=>({...frame(seq),seq:String(seq)}))})
    await done
    expect(received).toEqual([2,3,4,5,'commentary','match_end'])
  } finally {
    client.terminate()
    sockets.close()
    server.close()
  }
})

it('delivers all live frames to 55 peers within one second', async () => {
  const {server,sockets,broadcast} = createService({query:async()=>({rows:[]})},'test')
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const addr = server.address()
  if (!addr || typeof addr==='string') throw Error()
  const clients = Array.from({length:55},()=>new WebSocket(`ws://127.0.0.1:${addr.port}/ws`))
  try {
    await Promise.all(clients.map(client=>once(client,'open')))
    const received = clients.map(client=>new Promise<number[]>(resolve=>{
      const seqs:number[] = []
      client.on('message',data=>{
        seqs.push(JSON.parse(data.toString()).seq)
        if(seqs.length===3) resolve(seqs)
      })
    }))
    const start = performance.now()
    for(const seq of [1,2,3]) broadcast('demo',frame(seq))
    const result = await Promise.all(received)
    const elapsed = performance.now()-start
    console.log('55 clients, 3 frames each in',Math.ceil(elapsed),'ms')
    expect(elapsed).toBeLessThan(1000)
    for(const seqs of result) expect(seqs).toEqual([1,2,3])
  } finally {
    for(const client of clients) client.terminate()
    sockets.close()
    server.close()
  }
})
