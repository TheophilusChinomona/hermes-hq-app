import WS from 'ws'
import type {ConnectPlugin} from './pluginSocket'
import {maxKeys,shellFailure,shellRoute,type ShellSize,type ShellPhase} from '../src/shared/shells'

// One reconnect cursor per view. Only a live xterm owns its scrollback, so a
// newly opened page starts at byte 0 and lets the gateway replay what it kept.
export class ShellLink {
  private ws?:WS
  private timer?:ReturnType<typeof setTimeout>
  private closed=false
  private connected=false
  private live=false
  private failures=0
  private since=0
  private pending=Buffer.alloc(0)
  private inflight=0
  constructor(
    private dial:ConnectPlugin,private session:string,private size:ShellSize,
    private status:(phase:ShellPhase,message:string,reset?:boolean)=>void,
    private output:(bytes:Buffer)=>void,
    private check:()=>boolean
  ){}
  private stop(phase:ShellPhase,message:string){
    this.detach()
    this.status(phase,message)
  }
  detach(){
    this.closed=true
    clearTimeout(this.timer)
    this.pending.fill(0)
    this.pending=Buffer.alloc(0)
    const ws=this.ws
    this.ws=undefined
    if(ws){ws.resume();ws.terminate()}
  }
  end(){
    if(!this.live || this.ws?.readyState!==WS.OPEN) throw Error('Reconnect before ending this shell.')
    // A graceful close delivers the end command before dropping the tab.
    const ws=this.ws
    this.ws=undefined
    ws.send('{"type":"end"}')
    ws.resume()
    ws.close()
    this.detach()
  }
  resize(next:ShellSize){
    this.size=next
    if(this.live && this.ws?.readyState===WS.OPEN)this.ws.send(JSON.stringify({type:'resize',...next}))
  }
  keys(bytes:Uint8Array){
    if(this.closed||!this.connected)throw Error('Wait for the shell to connect.')
    if(this.live && this.ws?.readyState===WS.OPEN){
      if(this.ws.bufferedAmount>1024*1024)throw Error('Wait for the computer to catch up.')
      this.ws.send(bytes)
      return
    }
    if(this.pending.length+bytes.length>maxKeys)throw Error('Wait for the shell to reconnect.')
    this.pending=Buffer.concat([this.pending,bytes])
  }
  consume(length:number){
    this.inflight=Math.max(0,this.inflight-length)
    if(this.inflight<256*1024 && this.ws?.isPaused)this.ws.resume()
  }
  private retry(code:number){
    if(this.closed||!this.check())return
    this.live=false
    clearTimeout(this.timer)
    const message=shellFailure(code)
    if(message)return this.stop(code===1000?'ended':'stopped',message)
    if(++this.failures>=8 && !this.connected)return this.stop('stopped','Can’t reach Terminal. Check your connection and try again.')
    this.status('retrying','Reconnecting…')
    this.timer=setTimeout(()=>void this.start(),500*2**Math.min(this.failures-1,4))
  }
  async start(){
    if(this.closed||!this.check())return
    if(!this.failures)this.status('connecting','Connecting…')
    const dims=this.size
    let ws:WS
    try { ws=await this.dial(shellRoute,4<<20,{...dims,session:this.session,since:this.since}) }
    catch{return this.retry(0)}
    if(this.closed||!this.check()){ws.terminate();return}
    this.ws=ws
    let refused=0
    const watchdog=()=>{
      clearTimeout(this.timer)
      this.timer=setTimeout(()=>ws.terminate(),45_000)
    }
    watchdog()
    ws.on('unexpected-response',(_request,response)=>{
      refused=response.statusCode??0
      response.destroy()
      ws.terminate()
    })
    ws.on('error',()=>ws.terminate())
    ws.once('close',code=>{
      if(ws!==this.ws)return
      this.ws=undefined
      this.retry(refused||code)
    })
    ws.on('message',(raw,binary)=>{
      if(ws!==this.ws||this.closed||!this.check())return
      watchdog()
      const bytes=Array.isArray(raw)?Buffer.concat(raw):Buffer.isBuffer(raw)?raw:Buffer.from(raw)
      if(binary){
        if(!this.live||!Number.isSafeInteger(this.since+bytes.length))return ws.terminate()
        this.since+=bytes.length
        this.inflight+=bytes.length
        if(this.inflight>=1024*1024)ws.pause()
        return this.output(bytes)
      }
      try{
        const body=JSON.parse(bytes.toString('utf8'))
        if(body.type==='ping'&&ws.readyState===WS.OPEN)ws.send('{"type":"ping"}')
        if(body.type==='exit')return this.stop('ended',Number.isInteger(body.code)?'Exited with code '+body.code:'Shell ended.')
        if(body.type!=='ready'||this.live)return
        if(!Number.isSafeInteger(body.offset)||body.offset<0)return ws.terminate()
        const reset=this.since!==body.offset || (this.connected&&body.resumed!==true)
        this.live=true
        this.connected=true
        this.since=body.offset
        this.failures=0
        const name=typeof body.shell==='string'?body.shell.split(/[\\/]/).pop().replace(/[^\w.-]/g,'').slice(0,36):''
        let message=(body.resumed===true?'Reconnected':'Connected')+(name?' · '+name:'')
        if(this.pending.length){
          // Never send queued input to a new shell after the old one expired.
          if(body.resumed===true)ws.send(Buffer.from(this.pending))
          else message='New shell. Discarded keys typed while reconnecting.'
          this.pending.fill(0)
          this.pending=Buffer.alloc(0)
        }
        this.status('connected',message,reset)
        if(this.size!==dims)this.resize(this.size)
      }catch{ws.terminate()}
    })
  }
}

