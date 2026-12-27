import { afterEach,expect,it,vi } from 'vitest'
import { z } from 'zod'
import { localReason,slidingWindow } from '../src/server/chat.js'
import { createLLM } from '../src/server/llm.js'
import { createService } from '../src/server/http.js'
import request from 'supertest'
import jwt from 'jsonwebtoken'

const keys = {GEMINI_API_KEY:'test',GROQ_API_KEY:'test'}
const schema = z.strictObject({allowed:z.boolean(),reason:z.string()})
const decision = {allowed:false,reason:'Harassment'}
const groq = ()=>Response.json({choices:[{message:{content:JSON.stringify(decision)}}]})
afterEach(()=>{
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('checks obvious abuse locally and expires each attempt independently',()=>{
  for (const text of ['I will shoot you','kill all Muslims','https://spam.xyz','f.u.c.k','FREE bit.ly/a'])
    expect(localReason(text)).toBeTruthy()
  expect(localReason('That was a killer yorker!')).toBeNull()
  const take = slidingWindow()
  for (let t=0;t<5000;t+=1000) expect(take('a',t)).toBe(0)
  expect(take('a',5000)).toBe(5)
  expect(take('a',10000)).toBe(0)
  expect(take('a',10001)).toBe(1)
})

it('skips the model for local blocks and fails over on 429 before writing chat',async()=>{
  vi.stubEnv('LLM_PROVIDER','gemini')
  vi.stubEnv('LLM_FALLBACK_PROVIDER','groq')
  for (const [key,value] of Object.entries(keys)) vi.stubEnv(key,value)
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null,{status:429})).mockImplementation(groq)
  vi.stubGlobal('fetch',fetch)
  const query = vi.fn()
  const service = createService({query},'test')
  const token = jwt.sign({id:crypto.randomUUID(),email:'a@example.org',name:'Fan',role:'fan'},'test')
  const send = (text:string)=>request(service.app).post('/api/matches/demo/chat')
    .set('Authorization','Bearer '+token).send({text})
  await send('I will kill you').expect(422)
  expect(fetch).not.toHaveBeenCalled()
  await send('Example message').expect(422,{error:'Message blocked by moderation',reason:'Harassment'})
  expect(fetch.mock.calls[0][0]).toContain('generativelanguage.googleapis.com')
  expect(fetch.mock.calls[1][0]).toContain('api.groq.com')
  await send('Second example').expect(422)
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(query).not.toHaveBeenCalled()
  service.sockets.close()
})

it('gives the fallback time within the chat deadline and bounds general requests to 3s each',async()=>{
  vi.useFakeTimers()
  const fetch = vi.fn(()=>new Promise(()=>{}))
  vi.stubGlobal('fetch',fetch)
  const generate = createLLM(keys)
  const result = generate('test','text',schema,{totalMs:2500})
  await vi.advanceTimersByTimeAsync(1500)
  expect(fetch).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(1000)
  expect(await result).toBeNull()
  const other = generate('test','text',schema)
  await vi.advanceTimersByTimeAsync(2999)
  expect(fetch).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(1)
  expect(fetch).toHaveBeenCalledTimes(4)
  await vi.advanceTimersByTimeAsync(3000)
  expect(await other).toBeNull()
})

it('validates strict JSON and enforces both budget dimensions before requesting',async()=>{
  vi.useFakeTimers()
  const fetch = vi.fn().mockImplementationOnce(()=>Response.json({
    candidates:[{content:{parts:[{text:'{"allowed":"true","reason":""}'}]}}]
  })).mockImplementationOnce(groq).mockImplementationOnce(()=>new Response(null,{status:503}))
    .mockImplementationOnce(groq)
  vi.stubGlobal('fetch',fetch)
  const generate = createLLM({...keys,GEMINI_RPM:'1',GROQ_RPM:'1'})
  expect(await generate('test','text',schema)).toEqual(decision)
  expect(await generate('test','text',schema)).toBeNull()
  expect(await createLLM({...keys,GEMINI_TPM:'10',GROQ_TPM:'10'})('test','text',schema)).toBeNull()
  expect(await createLLM({...keys,LLM_PROVIDER:'none'})('test','text',schema)).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(2)
  await vi.advanceTimersByTimeAsync(60000)
  expect(await generate('test','text',schema)).toEqual(decision)
  expect(fetch).toHaveBeenCalledTimes(4)
})
