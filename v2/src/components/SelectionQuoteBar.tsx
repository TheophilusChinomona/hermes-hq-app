import { useLayoutEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, Quote } from 'lucide-react'
import { Button } from './ui'
import { uiText } from '../shared/localization'
import { quotePlacement, type QuoteRect } from '../shared/selectionQuotes'

export type SelectedQuote = { text: string; message: string }
type Props = {
  scope: string
  surface: () => HTMLElement | null
  commandSend: boolean
  blocked: boolean
  readOnly: boolean
  sendLabel: string
  quote: (selection: SelectedQuote, reply: string) => boolean
  send: (selection: SelectedQuote, reply: string, alternate: boolean) => Promise<boolean>
  handoff: (selection: SelectedQuote, reply: string, event: ClipboardEvent<HTMLTextAreaElement> | DragEvent<HTMLDivElement>) => boolean
}

// No store or transport dependency: other chat surfaces supply their own owner-bound adapter.
export function SelectionQuoteBar(props: Props) {
  const latest = useRef(props)
  latest.current = props
  const bar = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const selected = useRef<{range: Range; quote: SelectedQuote; node: HTMLElement} | undefined>(undefined)
  const [selection, select] = useState<SelectedQuote>()
  const [reply, write] = useState('')
  const [position, place] = useState<{left:number;top:number}>()
  const [sending, busy] = useState(false)
  const operation=useRef(0)
  const fit = useRef<() => void>(() => {})
  const dismiss = useRef<() => void>(() => {})

  // Revoke the old source before a newly selected conversation can receive DOM events.
  useLayoutEffect(() => {
    let pointer = false
    const highlight = 'hq-selection-quote'
    const highlights = (CSS as unknown as {highlights:Map<string,unknown>}).highlights
    let ownHighlight:unknown
    function close() {
      if(!selected.current)return
      if(highlights?.get(highlight)===ownHighlight)highlights?.delete(highlight)
      ownHighlight=undefined
      selected.current.node.removeAttribute('data-selection-held')
      selected.current = undefined
      operation.current++;busy(false)
      select(undefined); write(''); place(undefined)
      document.dispatchEvent(new Event('hq-selection-release'))
    }
    dismiss.current = close
    function measure() {
      const current = selected.current, root = latest.current.surface(), box = bar.current
      if (!current || !root || !box) return
      if (!current.node.isConnected || !root.contains(current.node)) return close()
      const log = current.node.closest<HTMLElement>('.messages,.thread-log,[role=log]') ?? root
      const viewport = log.getBoundingClientRect(), container = root.getBoundingClientRect()
      box.style.maxWidth=Math.max(0,container.width-16)+'px'
      const input=field.current
      if(input) {input.style.height='auto';input.style.height=Math.min(118,input.scrollHeight)+'px'}
      const dock = root.querySelector('.composer-dock')?.getBoundingClientRect()
      const header = root.querySelector(':scope > header')?.getBoundingClientRect()
      const bounds: QuoteRect = {left:Math.max(8,container.left+8),right:Math.min(innerWidth-8,container.right-8),
        top:Math.max(8,viewport.top+8,(header?.bottom ?? viewport.top)+8),bottom:Math.min(innerHeight-8,viewport.bottom-8,dock?.top ?? innerHeight)}
      const next = quotePlacement(Array.from(current.range.getClientRects()),bounds,box.offsetWidth,box.offsetHeight)
      if (!next) return close()
      place(next)
    }
    fit.current = measure
    function capture() {
      if (bar.current?.contains(document.activeElement)) return
      if(document.activeElement?.matches('textarea,input,[contenteditable=true]'))return close()
      const root=latest.current.surface(), native=window.getSelection()
      const start=native?.anchorNode?.parentElement?.closest<HTMLElement>('.message')
      const end=native?.focusNode?.parentElement?.closest<HTMLElement>('.message')
      if (!root || !native || native.isCollapsed || !native.rangeCount || !start || start!==end || !root.contains(start) ||
          !native.toString().trim() ||
          !native.anchorNode?.parentElement?.closest('.markdown,.user-content') ||
          !native.focusNode?.parentElement?.closest('.markdown,.user-content')) {
        if (!pointer) close()
        return
      }
      if (pointer) return
      const range=native.getRangeAt(0).cloneRange()
      const quote={text:native.toString(),message:start.dataset.mid!}
      if(selected.current?.quote.text===quote.text && selected.current.node===start) return
      close()
      start.dataset.selectionHeld='true'
      selected.current={range,quote,node:start}
      select(quote)
      // Custom highlight remains painted after focusing the textarea, without replacing transcript DOM.
      const HighlightClass=(window as unknown as {Highlight:new (...ranges:Range[])=>unknown}).Highlight
      if(HighlightClass) {
        ownHighlight=new HighlightClass(range)
        highlights?.set(highlight,ownHighlight)
      }
    }
    function down(e: PointerEvent) {
      if(bar.current?.contains(e.target as Node)) return
      close()
      const node=(e.target as Element).closest<HTMLElement>('.message')
      if(node && latest.current.surface()?.contains(node)) { node.dataset.selectionHeld='true'; pointer=true }
    }
    function up() {
      if(!pointer)return
      pointer=false
      latest.current.surface()?.querySelectorAll('[data-selection-held]').forEach(node=>node.removeAttribute('data-selection-held'))
      capture()
      document.dispatchEvent(new Event('hq-selection-release'))
    }
    function change() { if(!pointer) capture() }
    function focus(e: FocusEvent) {
      const target=e.target as Node
      if(selected.current && !bar.current?.contains(target) && !selected.current.node.contains(target))close()
    }
    function key(e: KeyboardEvent) {
      if(!selected.current)return
      if(e.key==='Escape') {
        e.preventDefault();e.stopPropagation()
        const source=selected.current.node.querySelector<HTMLElement>('.bubble')
        window.getSelection()?.removeAllRanges()
        close();source?.focus({preventScroll:true})
      }
      if(e.key==='Tab' && !bar.current?.contains(document.activeElement)) {e.preventDefault();field.current?.focus()}
    }
    const resize=new ResizeObserver(measure)
    const root=latest.current.surface()
    if(root)resize.observe(root)
    document.addEventListener('selectionchange',change)
    document.addEventListener('focusin',focus)
    document.addEventListener('pointerdown',down,true)
    document.addEventListener('pointerup',up)
    document.addEventListener('keydown',key,true)
    window.addEventListener('scroll',measure,true)
    window.addEventListener('resize',measure)
    return () => {
      close(); resize.disconnect()
      document.removeEventListener('selectionchange',change)
      document.removeEventListener('focusin',focus)
      document.removeEventListener('pointerdown',down,true)
      document.removeEventListener('pointerup',up)
      document.removeEventListener('keydown',key,true)
      window.removeEventListener('scroll',measure,true)
      window.removeEventListener('resize',measure)
    }
  },[props.scope])
  useLayoutEffect(() => { fit.current() },[selection,reply])

  async function submit(alternate=false) {
    if(!selection || !reply.trim() || props.blocked || sending)return
    const id=++operation.current
    busy(true)
    try {if(await props.send(selection,reply,alternate) && id===operation.current)dismiss.current()}
    finally {if(id===operation.current)busy(false)}
  }
  if(!selection)return null
  return createPortal(<div ref={bar} className="selection-quote-bar" role="group" aria-label={uiText('Reply to selection')}
    style={{left:position?.left ?? 0,top:position?.top ?? 0,visibility:position?'visible':'hidden'}}
    onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.stopPropagation()}}}
    onDrop={e=>{if(props.handoff(selection,reply,e))dismiss.current()}}>
    <textarea ref={field} rows={1} aria-label={uiText('Reply to this')} placeholder={uiText('Reply to this')}
      value={reply} onChange={e=>write(e.target.value)} readOnly={sending}
      onPaste={e=>{if(props.handoff(selection,reply,e))dismiss.current()}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return
        if(e.key==='Enter'&&!e.shiftKey&&(!e.altKey||props.commandSend)&&(!props.commandSend||e.metaKey||e.ctrlKey)) {
          e.preventDefault()
          void submit(!!(e.metaKey||e.ctrlKey)&&(!props.commandSend||e.altKey))
        }
      }}/>
    {reply ? <Button icon={ArrowUp} className="send" label={props.sendLabel} size={17} disabled={props.blocked||sending||!reply.trim()} onClick={()=>void submit()}/> :
      <button className="selection-quote-action" disabled={props.readOnly} onClick={()=>{if(props.quote(selection,reply))dismiss.current()}}><Quote size={15}/>{uiText('Quote')}</button>}
  </div>,document.body)
}
