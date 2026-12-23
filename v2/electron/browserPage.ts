import type {ServerRequestParams} from '../vendor/hermes/json-rpc-channel'

type PageRequest={action:string;ref?:string;selector?:string;text?:string;key?:string;amount?:number;to?:string;submit?:boolean;start?:number;count?:number;max?:number}
const actions=new Set(['read','elements','scroll','pin','hold','unpin','strobe','hover','click','press','type','back','forward','reload'])
const part=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max?v:undefined
function number(v:unknown){return typeof v==='number'&&Number.isFinite(v)?Math.round(v):undefined}

export function pageRequest(method:string,params:ServerRequestParams):PageRequest|undefined{
  if(method!=='preview.read'&&method!=='preview.act')return
  const action=method==='preview.read'?'read':String(params.action||'').toLowerCase()
  if(!actions.has(action)||params.vault||params.expression||params.allow_shortcut)return
  const q={action,ref:part(params.ref,128),selector:part(params.selector,400),text:part(params.text,4000),key:part(params.key,28),
    to:part(params.to,24),amount:number(params.amount),max:number(params.max),start:number(params.start),count:number(params.count),submit:params.submit===true}
  if(q.action==='type'&&!q.text)return
  if(q.action==='press'&&!['Enter','Tab','ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Escape',' '].includes(q.key||''))return
  return q
}

// This one closed function runs in Electron's isolated world. Pages and RPCs
// supply data only. Never run gateway scripts or return a form field's value.
function interact(q:PageRequest,url:string){
  const fail=(error:string)=>({success:false,error})
  if(location.href!==url)return fail('The page changed. Try again.')
  const page={url,title:document.title.slice(0,300)}
  const holder=globalThis as unknown as {hqPage?:{refs:Map<string,Element>;serial:number;marks:Map<HTMLElement,string>}}
  const state=holder.hqPage??={refs:new Map(),serial:0,marks:new Map()}
  const visible=(el:Element)=>el.isConnected&&el.getClientRects().length&&el.checkVisibility({visibilityProperty:true,opacityProperty:true})
  const protectedField=(el:Element)=>!!el.closest('input[type=password],input[type=file],input[type=hidden],[autocomplete*="password"],[autocomplete^="cc-"],[autocomplete="one-time-code"],[data-private]')
  const exclude='script,style,noscript,template,textarea,input,select,[contenteditable],[data-private],[aria-hidden=true]'
  // Walk visible text without changing focus, layout or the live document.
  function visibleText(root:Element|null,limit:number){
    if(!root||root.closest(exclude))return ''
    const nodes=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT,{
      acceptNode(node){
        if(node instanceof Element)return node.matches(exclude)?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_SKIP
        return node.parentElement&&visible(node.parentElement)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT
      },
    })
    let out='',block:Element|null=null
    for(let n=nodes.nextNode();n&&out.length<limit;n=nodes.nextNode()){
      const text=n.textContent?.trim()
      if(!text)continue
      const line=n.parentElement?.closest('p,li,div,main,section,article,pre,h1,h2,h3,h4,h5,h6,header,footer,tr,button')||null
      out+=(out?(block===line?' ':'\n'):'')+text.slice(0,limit-out.length)
      block=line
    }
    return out.slice(0,limit)
  }
  const label=(el:Element)=>(el.getAttribute('aria-label')||el.getAttribute('placeholder')||visibleText(el,100)||el.getAttribute('title')||'').trim().replace(/\s+/g,' ').slice(0,100)
  const clear=()=>{for(const [el,outline] of state.marks)el.style.outline=outline;state.marks.clear()}
  if(q.action==='unpin'){clear();return {...page,success:true}}
  if(q.action==='read'){
    const chars=Array.from(visibleText(document.body,2000000))
    const start=Math.min(chars.length,Math.max(0,q.start??0))
    const end=Math.min(chars.length,start+Math.max(1,Math.min(24000,q.count??24000)))
    return {...page,kind:'url',start,end,text:chars.slice(start,end).join(''),total_chars:chars.length}
  }
  if(q.action==='scroll'){
    const offset=q.to==='top'?-document.documentElement.scrollHeight:q.to==='bottom'?document.documentElement.scrollHeight:Math.max(-100000,Math.min(100000,q.amount??innerHeight*0.8))
    window.scrollBy({top:offset,behavior:'instant'})
    return {...page,success:true,acted:'Scrolled the page'}
  }
  if(q.action==='elements'||q.action==='strobe'){
    const limit=Math.max(1,Math.min(150,q.max??80))
    const elements=[]
    const refs=new Map<string,Element>()
    const inverse=new Map(Array.from(state.refs,([ref,el])=>[el,ref]))
    for(const el of document.querySelectorAll('a[href],button,input,textarea,select,summary,[role=button],[role=link],[tabindex],[contenteditable]')){
      if(!visible(el)||protectedField(el))continue
      const role=el.getAttribute('role')||el.tagName.toLowerCase()
      const ref=inverse.get(el)||('e'+(++state.serial))
      refs.set(ref,el)
      const r=el.getBoundingClientRect()
      elements.push({ref,role,label:label(el),off:r.bottom<0||r.top>innerHeight,disabled:el.matches(':disabled,[aria-disabled="true"]')})
      if(elements.length>=limit)break
    }
    state.refs=refs
    return {...page,success:true,elements}
  }
  let el:Element|null|undefined
  if(q.ref)el=state.refs.get(q.ref)
  else if(q.selector){
    // Avoid attribute and pseudo-class probes into private controls.
    if(!/^[a-z\d_#. >-]+$/i.test(q.selector))return fail('Choose an element by its ref, tag, class or ID.')
    try{const matches=document.querySelectorAll(q.selector);if(matches.length===1)el=matches[0]}catch{return fail('Invalid selector.')}
  }
  if(!(el instanceof HTMLElement)||!visible(el)||protectedField(el))return fail('Choose a visible element on the current page.')
  if(q.action==='pin'||q.action==='hold'){
    if(q.action==='pin')clear()
    if(state.marks.size>=40)return fail('Clear highlights before adding more.')
    if(!state.marks.has(el))state.marks.set(el,el.style.outline)
    el.style.outline='3px solid #397fe8'
    el.scrollIntoView({block:'nearest',behavior:'instant'})
  }else if(q.action==='hover'){
    el.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}))
  }else{
    if(el.matches(':disabled,[aria-disabled=true]')||el.closest('form:has(input[type=password]),form:has([autocomplete^="cc-"])'))return fail('This control needs the user.')
    if(q.action==='click'){
      const link:Element|null=el.closest('a')
      if(link){
        if(link instanceof HTMLAnchorElement){
          if((link.hasAttribute('href')||!!link.protocol)&&!/^https?:$/.test(link.protocol))return fail('Only web links can be opened.')
        }else{
          const href=link.getAttribute('href')||link.getAttribute('xlink:href')||''
          if(href){
            try{if(!/^https?:$/.test(new URL(href,location.href).protocol))return fail('Only web links can be opened.')}
            catch{return fail('Only web links can be opened.')}
          }
        }
      }
      el.click()
    }else if(q.action==='type'){
      if(!(el instanceof HTMLTextAreaElement||el instanceof HTMLInputElement&&['text','search','url','email'].includes(el.type))||el.readOnly)return fail('Choose an editable text field.')
      el.focus()
      el.value=q.text||''
      el.dispatchEvent(new Event('input',{bubbles:true}))
      el.dispatchEvent(new Event('change',{bubbles:true}))
      if(q.submit)el.form?.requestSubmit()
    }else if(q.action==='press'){
      el.focus()
      const key=q.key!
      const allowed=el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}))
      if(allowed&&key==='Enter'&&el instanceof HTMLInputElement)el.form?.requestSubmit()
      el.dispatchEvent(new KeyboardEvent('keyup',{key,bubbles:true}))
    }else return fail('Unsupported browser action.')
  }
  return {...page,success:true,acted:q.action}
}
export function pageScript(request:PageRequest,url:string){
  return '('+interact.toString()+')('+JSON.stringify(request)+','+JSON.stringify(url)+')'
}
