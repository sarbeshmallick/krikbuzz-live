import { useEffect, useState } from 'react'

export const base = '/api/matches/demo'
export class HttpError extends Error {
  constructor(message:string, public status:number) { super(message) }
}

export async function api<T>(path:string, token?:string, body?:object, signal?:AbortSignal):Promise<T> {
  const response=await fetch(path,{
    method:body?'POST':'GET',cache:'no-store',
    signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(12000)]) : AbortSignal.timeout(12000),
    headers:{...(token && {Authorization:'Bearer '+token}),...(body && {'Content-Type':'application/json'})},
    body:JSON.stringify(body)
  })
  if (response.status===401 && token) window.dispatchEvent(new CustomEvent('session-expired',{detail:token}))
  const data=await response.json()
  if (!response.ok) {
    const message=response.status===429 ? 'Slow down. Try again in '+(response.headers.get('Retry-After')||10)+'s.' :
      response.status===422 ? 'Message blocked by moderation. '+data.reason : data.error
    throw new HttpError(message,response.status)
  }
  return data
}

export function problem(e:unknown) {
  return e instanceof HttpError ? e.message : 'Connection interrupted. Please try again.'
}

export function useResource<T>(path:string | null, refresh:string, token?:string) {
  const [data,setData]=useState<T>()
  const [error,setError]=useState('')
  const [attempt,setAttempt]=useState(0)
  useEffect(()=>{
    if (!path) return
    const controller=new AbortController()
    setError('')
    api<T>(path,token,undefined,controller.signal).then(value=>{
      if (!controller.signal.aborted) setData(value)
    }).catch(e=>{ if (!controller.signal.aborted) setError(problem(e)) })
    return ()=>controller.abort()
  },[path,token,refresh,attempt])
  return {data,error,retry:()=>setAttempt(n=>n+1)}
}
