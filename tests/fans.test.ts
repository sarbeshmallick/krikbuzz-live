import { PGlite } from '@electric-sql/pglite'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import request from 'supertest'
import { afterAll,beforeAll,expect,it,vi } from 'vitest'
import { readConfig } from '../src/server/config.js'
import { initialize,type Database } from '../src/server/db.js'
import { createService } from '../src/server/http.js'
import { scorePrediction } from '../src/server/predictions.js'
import { buckets } from '../src/shared/fans.js'

const pg = new PGlite()
const db:Database = {async query(sql,params) {
  if (params) return pg.query(sql,params)
  await pg.exec(sql)
  return {rows:[]}
}}
const config = readConfig({
  DATABASE_URL:'postgres://localhost/test',JWT_SECRET:'test',
  ADMIN_EMAIL:'admin@example.org',ADMIN_PASSWORD:'test',
  DEMO_FAN_EMAIL:'fan@example.org',DEMO_FAN_PASSWORD:'test'
})
vi.stubEnv('LLM_PROVIDER','none')
const {app,server,sockets} = createService(db,config.secret)
const api = request(app)
const base = '/api/matches/demo'
let fan:string, admin:string, second:string, ws:WebSocket
const frames:Record<string,unknown>[] = []
beforeAll(async()=>{
  await initialize(db,config)
  fan = 'Bearer '+(await api.post('/api/auth/login').send(config.fan)).body.token
  admin = 'Bearer '+(await api.post('/api/auth/login').send(config.admin)).body.token
  second = 'Bearer '+(await api.post('/api/auth/signup').send({
    email:'b@example.org',name:'A Fan',password:'test'
  })).body.token
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const address = server.address()
  if (!address || typeof address==='string') throw Error()
  ws = new WebSocket('ws://127.0.0.1:'+address.port+'/ws')
  ws.on('message',raw=>frames.push(JSON.parse(raw.toString())))
  await once(ws,'open')
})
afterAll(async()=>{
  vi.unstubAllEnvs()
  ws?.terminate()
  sockets.close()
  server.close()
  await pg.close()
})

it('awards exact, adjacent and distant points at inclusive boundaries',()=>{
  for (const runs of [0,5,6,10,11,26]) {
    expect(buckets.map(b=>scorePrediction(b,runs))).toEqual(
      runs<6 ? [10,3,0] : runs<11 ? [3,10,3] : [0,3,10])
  }
})

it('locks at the first legal ball, settles extras, and broadcasts the current cycle ranking',async()=>{
  const picks = base+'/predictions'
  const submit = (auth:string,bucket:string,over=1,innings=1) =>
    api.post(picks).set('Authorization',auth).send({innings,over,bucket})
  const simulate = (event:string,count=1)=>api.post(base+'/simulate').set('Authorization',admin)
    .send({event,count}).expect(200)
  const mine = async()=> (await api.get(picks+'/me').set('Authorization',fan).expect(200)).body.predictions
  await api.post(picks).expect(401)
  await api.get(picks+'/me').expect(401)
  await submit(fan,'5+').expect(400)
  await submit(fan,'0-5',6).expect(400)
  await submit(fan,'6-10').expect(201)
  await submit(fan,'11+').expect(409,{error:'Prediction already submitted for this over'})
  await simulate('wide')
  await submit(second,'0-5').expect(201)
  await simulate('four')
  await submit(admin,'11+').expect(409)
  await submit(fan,'11+').expect(409,{error:'Prediction already submitted for this over'})
  expect((await mine())[0].status).toBe('locked')
  await simulate('noball')
  await simulate('dot',4)
  expect((await mine())[0].status).toBe('locked')
  await simulate('dot')
  expect(await mine()).toMatchObject([{bucket:'6-10',actualRuns:6,points:10,status:'scored'}])
  const {leaderboard} = (await api.get(base+'/leaderboard').expect(200)).body
  expect(leaderboard).toMatchObject([
    {rank:1,name:'Demo Fan',points:10,exactHits:1,closeHits:0,totalScored:1},
    {rank:2,name:'A Fan',points:3,exactHits:0,closeHits:1,totalScored:1}
  ])
  await vi.waitFor(()=>expect(frames).toContainEqual({type:'leaderboard_update',cycleNumber:1,leaderboard}))
  const duplicate = await Promise.all([submit(fan,'0-5',2),submit(fan,'11+',2)])
  expect(duplicate.map(r=>r.status).sort()).toEqual([201,409])
  await submit(fan,'11+',1,2).expect(201)
  await simulate('wicket',10)
  await submit(second,'0-5',5).expect(409)
  await pg.exec('UPDATE matches SET cycle_number=2')
  expect(await mine()).toEqual([])
  await api.get(base+'/leaderboard').expect(200,{leaderboard:[]})
})

it('rejects abuse, stores only allowed messages and limits concurrent sends per user',async()=>{
  const url = base+'/chat'
  const send = (text:string,auth=fan)=>api.post(url).set('Authorization',auth).send({text})
  await api.post(url).expect(401)
  await send('   ').expect(400)
  await send('x'.repeat(301)).expect(400)
  await send('I will kill you').expect(422,{error:'Message blocked by moderation',reason:'Threats or encouragement of harm'})
  const {message} = (await send('  Great shot!  ').expect(201)).body
  expect(message).toEqual({id:expect.any(String),userId:expect.any(String),userName:'Demo Fan',
    createdAt:expect.any(String),text:'Great shot!'})
  await vi.waitFor(()=>expect(frames).toContainEqual({type:'chat',message}))
  await api.get(url).expect(200,{messages:[message]})
  const results = await Promise.all(Array.from({length:6},()=>send('Nice',second)))
  expect(results.filter(r=>r.status===201)).toHaveLength(5)
  expect(Number(results.find(r=>r.status===429)?.headers['retry-after'])).toBeGreaterThan(0)
  await send('Nice').expect(201)
  await pg.exec(`INSERT INTO chat_messages (id,match_id,user_id,user_name,text,created_at)
    SELECT gen_random_uuid(),'demo',id,name,n::text,now()+n*interval '1 second'
    FROM users CROSS JOIN generate_series(1,60) n WHERE role='admin'`)
  const history = (await api.get(url)).body.messages
  expect(history.map((m:{text:string})=>m.text)).toEqual(Array.from({length:50},(_,i)=>String(i+11)))
})
