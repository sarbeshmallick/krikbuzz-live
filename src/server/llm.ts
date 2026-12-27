import { z } from 'zod'

type Provider = 'gemini' | 'groq'
type Usage = { at:number, tokens:number }
export type Generate = ReturnType<typeof createLLM>

function limit(value: string | undefined, defaultValue: number) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= 0 ? n : defaultValue
}

export function createLLM(env: NodeJS.ProcessEnv = process.env) {
  const primary = env.LLM_PROVIDER ?? 'gemini'
  const fallback = env.LLM_FALLBACK_PROVIDER ?? 'groq'
  const providers = primary === 'none' ? [] : [...new Set([primary,fallback])]
    .filter((p): p is Provider => p === 'gemini' || p === 'groq')
    .filter(p => env[p.toUpperCase()+'_API_KEY']?.trim())
  const usage: Record<Provider,Usage[]> = {gemini:[],groq:[]}
  const cooldown = {gemini:0,groq:0}
  const commentaryCalls:number[] = []
  const commentaryLimit = limit(env.COMMENTARY_RPM,6)
  function reserve(p:Provider,tokens:number) {
    const now = Date.now()
    if (cooldown[p] > now) return false
    const window = usage[p] = usage[p].filter(u => now-u.at < 60000)
    const prefix = p.toUpperCase()
    if (window.length >= limit(env[prefix+'_RPM'],5) ||
      window.reduce((sum,u)=>sum+u.tokens,tokens) > limit(env[prefix+'_TPM'],6000)) return false
    window.push({at:now,tokens})
    return true
  }

  async function request(p:Provider, instruction:string, input:string, output:number, signal:AbortSignal) {
    const gemini = p === 'gemini'
    const key = env[p.toUpperCase()+'_API_KEY']!.trim()
    const model = env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
    const url = gemini
      ? 'https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent'
      : 'https://api.groq.com/openai/v1/chat/completions'
    const body = gemini ? {
      systemInstruction:{parts:[{text:instruction}]},
      contents:[{role:'user',parts:[{text:input}]}],
      generationConfig:{responseMimeType:'application/json',temperature:0,maxOutputTokens:output}
    } : {
      model:env.GROQ_MODEL || 'qwen/qwen3.8-27b',
      messages:[{role:'system',content:instruction},{role:'user',content:input}],
      response_format:{type:'json_object'},temperature:0,max_completion_tokens:output
    }
    const response = await fetch(url,{
      method:'POST', signal, body:JSON.stringify(body),
      headers:{'Content-Type':'application/json',...(gemini ? {'x-goog-api-key':key} : {Authorization:'Bearer '+key})}
    })
    if (!response.ok) {
      if (response.status === 429) {
        const retry = response.headers?.get('retry-after')
        const ms = retry && !/^\d+$/.test(retry) ? Date.parse(retry)-Date.now() : Number(retry)*1000
        cooldown[p] = Date.now()+Math.max(60000,ms || 0)
      }
      void response.body?.cancel().catch(()=>{})
      throw Error('Provider unavailable')
    }
    const data = await response.json()
    const text = gemini ? data.candidates[0].content.parts.at(-1).text : data.choices[0].message.content
    return JSON.parse(text)
  }

  return async function generateJSON<T>(instruction:string, input:string, schema:z.ZodType<T>,
    options:{totalMs?:number, maxOutputTokens?:number, commentary?:boolean} = {}): Promise<T | null> {
    const deadline = Date.now() + (options.totalMs ?? 6000)
    const output = options.maxOutputTokens ?? 256
    // Reserve conservatively before fetch, including failed and concurrent requests.
    const tokens = Buffer.byteLength(instruction)+Buffer.byteLength(input)+128+output
    for (const [index,p] of providers.entries()) {
      const left = deadline-Date.now()
      if (left <= 0) break
      if (options.commentary) {
        while (commentaryCalls.length && commentaryCalls[0] <= Date.now()-60000) commentaryCalls.shift()
        if (commentaryCalls.length >= commentaryLimit) break
      }
      if (!reserve(p,tokens)) continue
      if (options.commentary) commentaryCalls.push(Date.now())
      const timeout = Math.min(3000, index+1 < providers.length ? Math.ceil(left*0.6) : left)
      const controller = new AbortController()
      let timer: NodeJS.Timeout | undefined
      try {
        const expired = new Promise<never>((_,reject) => {
          timer = setTimeout(() => { controller.abort(); reject(Error('Provider timed out')) }, timeout)
        })
        const value = await Promise.race([request(p,instruction,input,output,controller.signal),expired])
        return schema.parse(value)
      } catch {
        // Invalid JSON, failed validation, timeouts and HTTP errors all allow one failover.
      } finally { clearTimeout(timer) }
    }
    return null
  }
}
