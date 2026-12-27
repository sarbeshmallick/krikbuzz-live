import { afterAll,beforeAll,expect,it,vi } from 'vitest'
import { PGlite } from '@electric-sql/pglite'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import request from 'supertest'
import { initialize,type Database } from '../src/server/db.js'
import { readConfig } from '../src/server/config.js'
import { createService } from '../src/server/http.js'
import { numbersVerified } from '../src/server/grounding.js'
import { factSheet } from '../src/server/facts.js'
import { createLLM } from '../src/server/llm.js'

const pg = new PGlite()
let committedAt=0,receivedAt=0
const db:Database = {async query(sql,params) {
  if (sql.includes('INSERT INTO balls')) {
    const saved=await pg.query(sql,params)
    if (!committedAt) committedAt=performance.now()
    return saved
  }
  if (params) return pg.query(sql,params)
  await pg.exec(sql)
  return {rows:[]}
}}
const config = readConfig({
  DATABASE_URL:'postgres://localhost/test',JWT_SECRET:'test',
  ADMIN_EMAIL:'admin@example.org',ADMIN_PASSWORD:'test',
  DEMO_FAN_EMAIL:'fan@example.org',DEMO_FAN_PASSWORD:'test'
})
vi.stubEnv('LLM_PROVIDER','gemini')
vi.stubEnv('LLM_FALLBACK_PROVIDER','none')
vi.stubEnv('GEMINI_API_KEY','test')
vi.stubEnv('GEMINI_RPM','100')
vi.stubEnv('GEMINI_TPM','500000')
vi.stubEnv('COMMENTARY_RPM','10')
const {app,server,sockets}=createService(db,config.secret)
const api=request(app)
const base='/api/matches/demo'
let admin:string,ws:WebSocket
const events:Record<string,unknown>[]=[]
const response=(v:unknown)=>Response.json({candidates:[{content:{parts:[{text:JSON.stringify(v)}]}}]})
let release!:(res:Response)=>void
const stalled=new Promise<Response>(resolve=>{release=resolve})
const fetchMock=vi.fn(async (_url:string,init:RequestInit)=>{
  const data=JSON.parse(JSON.parse(String(init.body)).contents[0].parts[0].text)
  if (data.question) {
    return response({answer:data.question==='Score?' ? data.clauses.join(' | ') : 'IND scored 98765 runs.'})
  }
  if (data.options) {
    if (data.facts.innings===2) return response({summary:'Wrong score 999',highlights:['fake','fake','fake']})
    return response({summary:data.score+' | '+data.conclusions[1],highlights:data.options.slice(-3)})
  }
  if (data.runsOffBat===4) return stalled
  return response({commentary:data.batter+' smashes 9999 off '+data.bowler+' for six!'})
})
const simulate=(event:string,count=1)=>api.post(base+'/simulate').set('Authorization',admin).send({event,count}).expect(200)
const ask=(question:string)=>api.post(base+'/ask').send({question})
beforeAll(async()=>{
  vi.stubGlobal('fetch',fetchMock)
  await initialize(db,config)
  await pg.exec('UPDATE matches SET total_overs=1')
  admin='Bearer '+(await api.post('/api/auth/login').send(config.admin)).body.token
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address=server.address()
  if (!address || typeof address==='string') throw Error()
  ws=new WebSocket('ws://127.0.0.1:'+address.port+'/ws')
  ws.on('message',raw=>{
    if (!receivedAt) receivedAt=performance.now()
    events.push(JSON.parse(raw.toString()))
  })
  await once(ws,'open')
})
afterAll(async()=>{
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  ws?.terminate()
  sockets.close()
  server.close()
  await pg.close()
})

it('compares whole numeric values including decimal overs',()=>{
  expect(numbersVerified('Score 18/2 after 3.4 overs',{runs:18,wickets:2,overs:'3.4'})).toBe(true)
  expect(numbersVerified('18.4 or 818',{runs:18,overs:'3.4'})).toBe(false)
})

it('publishes fallback before model resolution, upgrades the same seq, and checks Ask facts',async()=>{
  const b=(await simulate('four')).body.balls[0]
  expect(b.commentary_source).toBe('grounded-fallback')
  expect(b.commentary).toMatch(/four/i)
  await vi.waitFor(()=>expect(events[0]).toEqual(b))
  const elapsed=receivedAt-committedAt
  console.log('DB response to local WebSocket receipt',elapsed.toFixed(2),'ms')
  expect(elapsed).toBeGreaterThanOrEqual(0)
  expect(elapsed).toBeLessThan(50)
  const wide=(await simulate('wide')).body.balls[0]
  expect(wide.commentary).toMatch(/wide/i)
  expect(wide.seq).toBe(b.seq+1)
  const line='IND 1 strikes four off AUS 11!'
  release(response({commentary:line}))
  await vi.waitFor(()=>expect(events).toContainEqual({type:'commentary',seq:b.seq,commentary:line,source:'llm'}))
  const saved=(await api.get(base+'/balls')).body.balls[0]
  expect(saved).toMatchObject({commentary:line,commentary_source:'llm'})
  await ask('  ').expect(400)
  await api.post('/api/matches/missing/ask').send({question:'Score?'}).expect(404)
  const calls=fetchMock.mock.calls.length
  for (const q of ['What is the weather?','Who will win?','IPL top scorer?','What is the ticket price?','Pitch report?']) {
    expect((await ask(q).expect(200)).body).toMatchObject({grounded:true,refused:true,source:'refusal',factsUsed:[]})
  }
  expect(fetchMock).toHaveBeenCalledTimes(calls)
  expect((await ask('Score?')).body).toMatchObject({source:'llm',answer:expect.stringContaining('5/0')})
  expect((await ask('Who is the top scorer?').set('Authorization',admin)).body).toMatchObject({
    source:'sql-facts',grounded:true,answer:expect.stringContaining('IND 1 with 4 runs')
  })
  expect((await ask('IND 1 batting stats')).body.answer).toContain('strike rate 400')
  expect((await ask('Extras?')).body.answer).toContain('1 wide')
  await simulate('wicket')
  await simulate('dot',4)
  await vi.waitFor(()=>expect(events.filter(e=>e.type==='innings_summary')).toHaveLength(1))
  expect((await ask('What is the chase equation?')).body.answer).toContain('6 runs from 6')
  expect((await ask('First innings last over')).body.answer).toContain('5 runs')
  const sheet=await factSheet(db,'demo')
  expect(sheet?.innings[0]).toMatchObject({wickets:1,runs:5,extras:1,
    topWicketTaker:{name:'AUS 11',economy:5},fallOfWickets:[{score:5,player:'IND 1'}]})
  expect(sheet?.innings[0].lastSix).toHaveLength(6)
  expect(sheet?.innings[0].partnerships).toHaveLength(2)
  await simulate('six')
  await vi.waitFor(()=>expect(events.filter(e=>e.type==='innings_summary')).toHaveLength(2))
  const {summaries}=(await api.get(base+'/summaries').expect(200)).body
  expect(summaries).toHaveLength(2)
  expect(summaries[0].summaryText).toContain('run rate')
  expect(summaries[1].summaryText).toContain('completed the chase')
  for (const summary of summaries) {
    expect(new Set(summary.highlights).size).toBe(3)
    expect(events).toContainEqual({type:'innings_summary',summary})
  }
  const history=(await api.get(base+'/balls')).body.balls
  expect(history.at(-1).commentary_source).toBe('grounded-fallback')
  expect(JSON.stringify(history)).not.toContain('9999')
})

it('limits commentary attempts separately without blocking other LLM uses',async()=>{
  const generate=createLLM({GEMINI_API_KEY:'test',COMMENTARY_RPM:'1'})
  const {z}=await import('zod')
  const schema=z.object({answer:z.string()})
  const data=JSON.stringify({question:'Score?',clauses:['ok']})
  expect(await generate('test',data,schema,{commentary:true})).toEqual({answer:'ok'})
  expect(await generate('test',data,schema,{commentary:true})).toBeNull()
  expect(await generate('test',data,schema)).toEqual({answer:'ok'})
})
