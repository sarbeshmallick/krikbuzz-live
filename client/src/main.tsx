import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Crosshair, MessagesSquare, Radio, Sparkles, WifiOff } from 'lucide-react'
import { AccountButtons, Alert, Tabs, useAccount } from './Controls.js'
import { Scoreboard, Feed, Mark } from './Score.js'
import { Ask, Chat, Predict } from './Fans.js'
import { useLive } from './useLive.js'
import '@fontsource/barlow-condensed/latin-700.css'
import './style.css'

const names=['Live Feed','Predict','Chat','Ask']
const icons=[<Radio/>,<Crosshair/>,<MessagesSquare/>,<Sparkles/>]
function MatchCentre() {
  const live=useLive()
  const account=useAccount()
  const [page,setPage]=useState('Live Feed')
  const [wide,setWide]=useState(()=>matchMedia('(min-width: 960px)').matches)
  useEffect(()=>{
    const query=matchMedia('(min-width: 960px)')
    const resize=()=>setWide(query.matches)
    query.addEventListener('change',resize)
    return ()=>query.removeEventListener('change',resize)
  },[])
  const visible=wide && page===names[0]?names[1]:page
  const tabs=wide?names.slice(1):names
  const panel=visible==='Live Feed'?<Feed live={live}/>:visible==='Chat'?<Chat key={account.session?.user?.id} live={live} account={account}/>:
    visible==='Ask'?<Ask key={live.view?.score.cycleNumber}/>:live.view?
      <Predict key={account.session?.user?.id+'-'+live.view.score.cycleNumber} account={account} live={live}/>:
      <div className="skeleton h-64"/>
  const navigation=<Tabs id="match" names={tabs} selected={visible} choose={name=>{
    if (!wide && page!==name) window.scrollTo(0,0)
    setPage(name)
  }} icons={wide?icons.slice(1):icons}/>
  return <>
    <header className="mast">
      <div className="wrap flex items-center">
        <div className="brand"><Mark/>Krikbuzz<span>Live</span></div>
        <h1>IND <span>vs</span> AUS <small>Demo</small></h1>
        <div className={'status '+(live.status==='LIVE'?'on':'')} role="status">
          {live.status==='LIVE'?<i/>:<WifiOff size={13}/>}{live.status}
        </div>
        <AccountButtons account={account}/>
      </div>
    </header>
    <main className="wrap">
      <Alert message={account.banner}/>
      {live.error && <Alert message={live.view?'Reconnecting. Showing the last saved score.':'Could not connect to the match.'} retry={live.retry}/>}
      <div className="match-top">
        <Scoreboard live={live}/>
        {!wide && navigation}
      </div>
      <div className="dashboard">
        {wide && <Feed live={live}/>}
        <div className="side">
          {wide && navigation}
          <div role="tabpanel" tabIndex={0} id="match-panel" aria-labelledby={'match'+tabs.indexOf(visible)}>{panel}</div>
        </div>
      </div>
    </main>
    {live.toast && <div className="toast" role="status">{live.toast}</div>}
  </>
}

createRoot(document.getElementById('root')!).render(<MatchCentre/>)
