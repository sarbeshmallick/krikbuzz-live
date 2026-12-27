import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import request from 'supertest'
import express from 'express'
import { initialize, poolOptions, type Database } from '../src/server/db.js'
import { createService } from '../src/server/http.js'
import { authenticate, requireRole } from '../src/server/auth.js'
import { readConfig } from '../src/server/config.js'

const config = readConfig({
  DATABASE_URL: 'postgres://localhost/test', JWT_SECRET: 'test-only',
  ADMIN_EMAIL: 'admin@example.org', ADMIN_PASSWORD: 'admin-test',
  DEMO_FAN_EMAIL: 'fan@example.org', DEMO_FAN_PASSWORD: 'demo-test'
})
const pg = new PGlite()
const db: Database = {
  async query(sql, params) {
    if (params) return pg.query(sql, params)
    await pg.exec(sql)
    return { rows: [] }
  }
}
const api = request(createService(db, config.secret).app)
beforeAll(async () => {
  await initialize(db, config)
  await pg.exec('UPDATE matches SET cycle_number = 4')
  await initialize(db, config)
})
afterAll(() => pg.close())

it('preserves seeds and match progress', async () => {
  expect((await pg.query('SELECT role FROM users ORDER BY role')).rows)
    .toEqual([{ role:'admin' }, { role:'fan' }])
  expect((await pg.query('SELECT id,cycle_number,total_overs FROM matches')).rows)
    .toEqual([{ id:'demo', cycle_number:4, total_overs:5 }])
})
it('enables remote TLS even with URL options', () => {
  expect(poolOptions(config.url).ssl).toBe(false)
  expect(poolOptions('postgres://db.example.org/demo?sslmode=require').ssl)
    .toEqual({ rejectUnauthorized:false })
})
it('serves health without querying PostgreSQL and reserves API paths', async () => {
  const query = vi.fn()
  await request(createService({ query }, 'test').app).get('/api/health').expect(200,{ status:'ok' })
  expect(query).not.toHaveBeenCalled()
  for (const path of ['/api/missing','/ws']) await api.get(path).expect(404, { error:'Not found' })
})
it('ignores role injection, hashes passwords and rejects duplicates', async () => {
  const input = { email:'New@example.org', name:'New', password:'my-test-password', role:'admin' }
  const { body } = await api.post('/api/auth/signup').send(input).expect(201)
  expect(body).toEqual({ token:expect.any(String), user:{
    id:expect.any(String), email:'new@example.org', name:'New', role:'fan'
  } })
  const hashes = await pg.query<{password_hash:string}>('SELECT password_hash FROM users WHERE id=$1',[body.user.id])
  expect(hashes.rows[0].password_hash).toMatch(/^\$2/)
  await api.post('/api/auth/signup').send(input).expect(409)
  await api.post('/api/auth/login').send(input).expect(200)
})
it('returns JSON for malformed input and wrong credentials', async () => {
  await api.post('/api/auth/signup').type('json').send('{').expect(400, { error:'Invalid request' })
  await api.post('/api/auth/login').send({...config.admin,password:'wrong'}).expect(401)
})
it('distinguishes invalid tokens from insufficient roles', async () => {
  const app = express()
  app.get('/', authenticate(config.secret), requireRole('admin'), (_,res) => res.sendStatus(204))
  await request(app).get('/').expect(401)
  await request(app).get('/').set('Authorization','Bearer invalid').expect(401)
  for (const role of ['fan','admin'] as const) {
    const { body } = await api.post('/api/auth/login').send(config[role]).expect(200)
    expect(body.user.role).toBe(role)
    await request(app).get('/').set('Authorization','Bearer ' + body.token)
      .expect(role === 'admin' ? 204 : 403)
  }
})

it('serializes admin deliveries, replays snapshots and resets without reusing seq', async () => {
  const service = createService(db,config.secret,undefined,3)
  const client = request(service.app)
  const path = '/api/matches/demo/simulate'
  const token = async (role: 'admin' | 'fan') =>
    'Bearer ' + (await client.post('/api/auth/login').send(config[role])).body.token
  const admin = await token('admin')
  const simulate = (event: string, count=1) => client.post(path).set('Authorization',admin).send({event,count})
  await client.post(path).expect(401)
  await client.post(path).set('Authorization',await token('fan')).expect(403)
  await simulate('dot',13).expect(400)
  await client.get('/api/matches/demo/balls?since=-1').expect(400)
  const first = (await simulate('wide').expect(200)).body.balls[0]
  expect(first).toMatchObject({seq:1, type:'ball', score:{runs:1, extras:1, legalBalls:0, overs:'0.0'}})
  await Promise.all([simulate('four').expect(200),simulate('noball').expect(200)])
  const list = async () => (await client.get('/api/matches').expect(200)).body.matches[0]
  expect(await list()).toMatchObject({runs:6, legalBalls:1, lastSeq:3, extras:2})
  await simulate('wicket',10).expect(200)
  expect(await list()).toMatchObject({runs:0, innings:2, target:7, lastSeq:13})
  await pg.exec(`INSERT INTO chat_messages (id,match_id,user_id,user_name,text)
    SELECT gen_random_uuid(),'demo',u.id,u.name,n::text
    FROM users u CROSS JOIN generate_series(1,503) n WHERE role='admin'`)
  const chase = (await simulate('six',12).expect(200)).body.balls
  expect(chase).toHaveLength(2)
  expect(chase[1].score.status).toBe('completed')
  await simulate('dot').expect(409)
  const replay = (await client.get('/api/matches/demo/balls?since=13').expect(200)).body.balls
  expect(replay).toEqual(chase)
  await vi.waitFor(async () => expect(await list()).toMatchObject({
    cycleNumber:5, innings:1, runs:0, lastSeq:15, target:null
  }),{timeout:8000,interval:200})
  expect((await client.get('/api/matches/demo/balls')).body.balls.map((b:{seq:number})=>b.seq)).toEqual([13,14,15])
  expect((await pg.query('SELECT count(*)::int AS n FROM chat_messages')).rows).toEqual([{n:500}])
  expect((await simulate('dot')).body.balls[0].seq).toBe(16)
  service.simulator.stop()
},15000)

it('selects the newest 200 or the first 1000 after an explicit cursor in ascending order', async () => {
  await pg.exec(`INSERT INTO matches (id,title,team_a,team_b,status,total_overs)
    VALUES ('pages','Pages','IND','AUS','live',5);
    INSERT INTO balls (seq,match_id,cycle_number,innings,over_number,ball_in_over,
    legal_ball_count,is_legal,batter,bowler,runs_off_bat,extras_runs,total_runs,is_wicket,score)
    SELECT n,'pages',1,1,1,1,0,false,'IND 1','AUS 11',0,1,1,false,'{}'
    FROM generate_series(17,1017) n`)
  const latest = (await api.get('/api/matches/pages/balls').expect(200)).body.balls
  expect(latest).toHaveLength(200)
  expect([latest[0].seq,latest.at(-1).seq]).toEqual([818,1017])
  const page = (await api.get('/api/matches/pages/balls?since=16').expect(200)).body.balls
  expect(page).toHaveLength(1000)
  expect([page[0].seq,page.at(-1).seq]).toEqual([17,1016])
})

