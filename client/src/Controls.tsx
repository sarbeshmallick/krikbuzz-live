import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LogOut, SlidersHorizontal, UserRound, X, RotateCw } from 'lucide-react'
import type { Session } from '../../src/shared/auth.js'
import { api, base, problem } from './api.js'

export function Alert({message,retry}:{message:string,retry?:()=>void}) {
  return message ? <div role="alert" className="alert">{message}
    {retry && <button className="flex items-center gap-1" onClick={retry}><RotateCw size={15}/>Retry</button>}
  </div> : null
}

export function Modal({title,close,children}:{title:string,close:()=>void,children:ReactNode}) {
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    return ()=>el.close()
  },[])
  return <dialog ref={ref} aria-labelledby="modal-heading" onCancel={close}
    onClick={e=>{if(e.target===ref.current)close()}}>
    <div className="p-5 sm:p-6">
      <div className="mb-5 flex items-center justify-between">
        <h2 id="modal-heading">{title}</h2>
        <button className="icon" aria-label="Close dialog" onClick={close}><X size={20}/></button>
      </div>
      {children}
    </div>
  </dialog>
}

export function Tabs({names,selected,choose,id,icons}:{names:string[],selected:string,
  choose:(name:string)=>void,id:string,icons?:ReactNode[]}) {
  return <div className="tabs" role="tablist" aria-label={id}>
    {names.map((name,index)=><button role="tab" key={name} id={id+index} aria-controls={id+'-panel'}
      aria-selected={name===selected} tabIndex={name===selected?0:-1} onClick={()=>choose(name)}
      onKeyDown={e=>{
        const next=({ArrowRight:(index+1)%names.length,ArrowLeft:(index+names.length-1)%names.length,
          Home:0,End:names.length-1} as Record<string,number>)[e.key]
        if (next===undefined) return
        e.preventDefault()
        choose(names[next])
        document.getElementById(id+next)?.focus()
      }}>{icons?.[index]}{name}</button>)}
  </div>
}

const storageKey='krikbuzz:session'
function expires(token:string) {
  try { return Number(JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).exp)*1000 || 0 }
  catch {return 0}
}
function readSession():Session | undefined {
  try { return JSON.parse(sessionStorage.getItem(storageKey) || 'null') || undefined } catch {return undefined}
}

export function useAccount() {
  const [session,setSession]=useState(readSession)
  const [modal,setModal]=useState('')
  const [banner,setBanner]=useState('')
  function save(value?:Session) {
    setSession(value)
    setModal('')
    setBanner('')
    try {
      if (value) sessionStorage.setItem(storageKey,JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
    } catch { /* Session remains in memory. */ }
  }
  useEffect(()=>{
    if (!session) return
    const end=()=>{save();setBanner('Session expired. Sign in again to continue.')}
    const remaining=expires(session.token)-Date.now()
    if (!session.user || remaining<=0) { end(); return }
    const timeout=setTimeout(end,remaining)
    function rejected(e:Event) {if ((e as CustomEvent).detail===session?.token) end()}
    window.addEventListener('session-expired',rejected)
    return ()=>{clearTimeout(timeout);window.removeEventListener('session-expired',rejected)}
  },[session])
  return {session,modal,banner,save,setModal,login:()=>setModal('auth')}
}
export type Account=ReturnType<typeof useAccount>

function Auth({account}:{account:Account}) {
  const [tab,setTab]=useState('Login')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const signup=tab==='Sign Up'
  const active=useRef(true)
  useEffect(()=>()=>{active.current=false},[])
  return <Modal title="Krikbuzz Live" close={()=>account.setModal('')}>
    <Tabs names={['Login','Sign Up']} id="account" selected={tab} choose={name=>{setTab(name);setError('')}}/>
    <form className="mt-5 grid gap-4" role="tabpanel" id="account-panel" aria-labelledby={'account'+Number(signup)}
      onSubmit={async e=>{
        e.preventDefault()
        const data=Object.fromEntries(new FormData(e.currentTarget))
        setBusy(true)
        setError('')
        try {
          const session=await api<Session>('/api/auth/'+(signup?'signup':'login'),undefined,data)
          if (active.current) account.save(session)
        } catch(e){setError(problem(e))} finally{setBusy(false)}
      }}>
      {signup && <label>Name<input name="name" autoComplete="name" maxLength={100} required/></label>}
      <label>Email<input type="email" name="email" autoComplete="email" required/></label>
      <label>Password<input type="password" name="password" autoComplete={signup?'new-password':'current-password'} required/></label>
      <Alert message={error}/>
      <button className="primary" disabled={busy}>{busy?'Please wait…':signup?'Create account':'Sign in'}</button>
    </form>
  </Modal>
}

function Admin({account}:{account:Account}) {
  const [error,setError]=useState('')
  const [progress,setProgress]=useState('')
  const [busy,setBusy]=useState(false)
  return <Modal title="Simulate a delivery" close={()=>account.setModal('')}>
    <div className="grid grid-cols-2 gap-3">
      {Object.entries({'Next ball':'',Four:'four',Six:'six',Wicket:'wicket',Wide:'wide','No-ball':'noball'})
        .map(([label,event])=><button key={label} className="secondary" disabled={busy}
          onClick={async()=>{
            setBusy(true);setError('');setProgress('Sending…')
            try {
              await api(base+'/simulate',account.session?.token,event?{event}:{})
              setProgress(label+' sent')
            } catch(e){setError(problem(e));setProgress('')} finally{setBusy(false)}
          }}>{label}</button>)}
    </div>
    <p role="status" className="mt-4">{progress}</p><Alert message={error}/>
  </Modal>
}

export function AccountButtons({account}:{account:Account}) {
  const user=account.session?.user
  return <>
    {user ? <div className="account flex items-center gap-2">
      {user.role==='admin' && <button aria-label="Admin controls" className="icon" onClick={()=>account.setModal('admin')}>
        <SlidersHorizontal size={17}/></button>}
      <div className="grid text-xs"><b className="max-w-20 truncate">{user.name}</b>
        <span className="role">{user.role}</span></div>
      <button className="icon" aria-label="Logout" onClick={()=>account.save()}><LogOut size={16}/></button>
    </div> : <button className="primary sign" onClick={account.login} aria-label="Sign in or sign up">
      <UserRound size={16}/>Sign in</button>}
    {account.modal==='auth' && <Auth account={account}/>}
    {account.modal==='admin' && user?.role==='admin' && <Admin account={account}/>}
  </>
}
