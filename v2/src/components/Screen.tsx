import { useEffect, useRef, useState } from 'react'
import type RFB from '@novnc/novnc'
import { Eye, Hand, Monitor, RefreshCw,ZoomIn,ZoomOut,Keyboard } from 'lucide-react'
import type { Bot, ScreenOwner } from '../shared/types'
import { errorText } from '../shared/identity'
import { toast, get, modal } from '../store'
import {ScreenKeyboard} from './ScreenKeyboard'
import './display.css'
import {useLiveTool} from '../liveTools'
import { Button, Dialog, Spinner } from './ui'

import { DisplayChannel } from './DisplayChannel'

export function Screen({ bot }: { bot: Bot }) {
  const viewport = useRef<HTMLDivElement>(null)
  const viewer=useRef<RFB|undefined>(undefined)
  const scroller=useRef<HTMLDivElement>(null)
  const [keys,keyboard]=useState(false)
  const [zoom,scale]=useState(1)
  const channel = useRef<DisplayChannel>(undefined)
  const [attempt, reload] = useState(0)
  const [owner, assign] = useState<ScreenOwner>('bot')
  const [ready, setReady] = useState(false),
    [error, fail] = useState(''),
    [busy, working] = useState(false)
  useLiveTool('screen',!error,()=>{
    channel.current?.close()
    if(get().modal==='screen')modal()
  })
  useEffect(() => {
    const wire = new DisplayChannel()
    channel.current = wire
    let mounted = true,
      rfb: RFB | undefined
    setReady(false)
    keyboard(false)
    scale(1)
    fail('')
    assign('bot')
    working(false)
    const root = viewport.current!
    const closed = (message: string) => {
      if (!mounted) return
      setReady(false)
      keyboard(false)
      fail((e) => e || message)
      wire.close()
    }
    const timeout = setTimeout(() => closed('This computer did not respond. Try reconnecting.'), 22000)
    const off = window.hq.screenListen((packet) => {
      if (packet.id !== wire.id || !mounted || !rfb) return
      if (packet.kind === 'owner') {
        assign(packet.owner)
        if(packet.owner!=='you')keyboard(false)
        rfb.viewOnly = packet.owner !== 'you'
        rfb.focusOnClick = !rfb.viewOnly
        if (!rfb.viewOnly) rfb.focus()
      } else wire.receive(packet)
    })
    async function start() {
      const { default: Viewer } = await import('@novnc/novnc')
      if (!mounted || wire.readyState === 3) return
      rfb = viewer.current = new Viewer(root, wire, { shared: true })
      rfb.scaleViewport = true
      rfb.resizeSession = false
      rfb.viewOnly = true
      rfb.focusOnClick = false
      rfb.showDotCursor = true
      rfb.addEventListener('connect', () => {
        if (mounted && wire.readyState === 1) {
          clearTimeout(timeout)
          wire.connected()
          setReady(true)
        }
      })
      rfb.addEventListener('disconnect', () => closed('Screen disconnected.'))
      rfb.addEventListener('credentialsrequired', () =>
        closed('Your Hermes gateway could not authorize the screen.'),
      )
      await window.hq.call('screenOpen', { id: wire.id, profile: bot.id })
    }
    void start().catch((e) => closed(errorText(e)))
    return () => {
      mounted = false
      clearTimeout(timeout)
      off()
      viewer.current=undefined
      rfb?.disconnect()
      wire.close()
      root.replaceChildren()
      channel.current = undefined
    }
  }, [attempt, bot.id])
  function magnify(next:number){
    const el=scroller.current
    if(!el)return
    const x=(el.scrollLeft+el.clientWidth/2)*next/zoom-el.clientWidth/2
    const y=(el.scrollTop+el.clientHeight/2)*next/zoom-el.clientHeight/2
    scale(next)
    requestAnimationFrame(()=>el.scrollTo(x,y))
  }
  async function control() {
    const wire = channel.current
    if (!wire || busy) return
    working(true)
    try {
      const changed = await window.hq.call('screenControl', { id: wire.id, take: owner === 'bot' })
      if (channel.current === wire && changed === 'another') toast('Another viewer has control.')
    } catch (error) {
      toast(error)
    } finally {
      if (channel.current === wire) working(false)
    }
  }
  return (
    <Dialog label={bot.name + '’s computer'} header className="screen-dialog">
      <div className="live-screen">
        <div className="display-scroll" ref={scroller} tabIndex={zoom>1?0:undefined} aria-label="Pan screen" role="region">
          <div className="screen-viewport" style={{width:zoom*100+'%',height:zoom*100+'%'}} aria-label="Live computer screen" role="img" ref={viewport}/>
        </div>
        {!ready && (
          <div className="screen-placeholder" role="status">
            {error ? (
              <>
                <Monitor size={32} />
                <span>{error}</span>
                <button className="secondary" onClick={() => modal('computer', bot.id)}>Bot’s computer</button>
                <button className="secondary" onClick={() => reload((v) => v + 1)}>
                  Reconnect
                </button>
              </>
            ) : (
              <>
                <Spinner size={22} />
                Connecting…
              </>
            )}
          </div>
        )}
      </div>
      {keys&&owner==='you'&&ready&&<ScreenKeyboard viewer={viewer}/>}
      <div className="screen-controls">
        {owner === 'you' ? <Hand size={16} /> : <Eye size={16} />}
        <span role="status">
          {!ready
            ? 'View only'
            : owner === 'you'
              ? 'You have control'
              : owner === 'another'
                ? 'Another viewer has control'
                : 'Watching · ' + bot.name + ' has control'}
        </span>
        {owner==='you'&&ready&&<Button plain label="Screen keyboard" icon={Keyboard} aria-pressed={keys} onClick={()=>keyboard(!keys)}/>}
        <Button plain icon={ZoomOut} label="Zoom out" size={16} disabled={!ready||zoom<=1} onClick={()=>magnify(zoom-.5)}/>
        <button type="button" className="display-zoom" aria-label="Fit screen" disabled={!ready||zoom===1} onClick={()=>magnify(1)}>{zoom===1?'Fit':zoom*100+'%'}</button>
        <Button plain icon={ZoomIn} label="Zoom in" size={16} disabled={!ready||zoom>=4} onClick={()=>magnify(zoom+.5)}/>
        <Button
          plain
          icon={RefreshCw}
          label="Reconnect screen"
          size={15}
          onClick={() => reload((v) => v + 1)}
        />
        <button
          disabled={busy || !ready || owner === 'another'}
          className={owner === 'you' ? 'primary' : 'secondary'}
          onClick={() => void control()}
        >
          {busy ? <Spinner /> : owner === 'you' ? 'Give control back' : 'Take control'}
        </button>
      </div>
    </Dialog>
  )
}
