import type {ElectronApplication} from '@playwright/test'

type GatewayState=typeof globalThis&{studioAttempts:number;library:Map<string,string>;confirmed:string[]}
export async function studioFiles(app:ElectronApplication,base:string){
  await app.evaluate(({dialog},base)=>{
    const state=globalThis as GatewayState
    state.studioAttempts=1
    const root='/Studio'
    const versions=root+'/Board.versions'
    const files=state.library=new Map([[root+'/Board.html','<h2>First draft</h2>'],[root+'/Design/Notes.md','# Walnut samples']])
    const dirs=new Set([root,root+'/Design'])
    state.confirmed=[]
    dialog.showMessageBox=async(...args:unknown[])=>{
      const options=args.at(-1) as Electron.MessageBoxOptions
      if(options.defaultId!==0||!options.detail?.includes('On the gateway · jasper')||!options.detail.includes('/Studio/Board.html'))
        throw Error('Unexpected version confirmation')
      state.confirmed.push(options.message)
      return {response:1,checkboxChecked:false}
    }
    const next=globalThis.fetch
    globalThis.fetch=async(input,init)=>{
      const url=new URL(input instanceof Request?input.url:input)
      if(url.origin!==base||!/^\/api\/(?:fs|git|files)\//.test(url.pathname))return next(input,init)
      const query=url.searchParams
      if(new Headers(init?.headers).get('authorization')!=='Bearer fixture-access'||query.get('profile')!=='jasper')return new Response(null,{status:401})
      const path=query.get('path')||''
      const text=files.get(path)
      const body=init?.body?JSON.parse(String(init.body)):{}
      const missing=()=>new Response(null,{status:404})
      switch(url.pathname){
        case '/api/fs/default-cwd':return Response.json({cwd:root})
        case '/api/fs/list':{
          if(!dirs.has(path))return Response.json({error:'ENOENT',entries:[]})
          const entries=[...dirs,...files.keys()].filter(item=>item.slice(0,item.lastIndexOf('/'))===path)
          return Response.json({entries:entries.map(p=>({path:p,name:p.slice(path.length+1),isDirectory:dirs.has(p)}))})
        }
        case '/api/fs/git-root':return Response.json({root})
        case '/api/git/status':return Response.json({files:[{path:'Design/Notes.md',staged:true,unstaged:true}]})
        case '/api/git/review/list':return Response.json({files:[{path:'Design/Notes.md',status:'M'},{path:'Design/Old.md',status:'D'},{path:'Outside.md',status:'A'}]})
        case '/api/git/review/diff':
          if(query.get('file')==='Design/Notes.md'&&query.get('scope')==='uncommitted')
            return Response.json({diff:query.get('staged')==='true'?'+Staged veneer':'+Working veneer'})
          return missing()
        case '/api/files/mkdir':
          if(init?.method!=='POST'||body.path!==versions)return missing()
          dirs.add(versions)
          return Response.json({ok:true,path:versions})
        case '/api/fs/write-text':
          if(init?.method!=='POST'||body.session_id!=='jasper-main'||!dirs.has(versions)||
            !/^\/Studio\/Board(?:\.html|\.versions\/(?:versions\.json|v\d+\.html))$/.test(body.path))return missing()
          files.set(body.path,body.content)
          return Response.json({ok:true,path:body.path,byteSize:Buffer.byteLength(body.content)})
      }
      if(query.get('session_id')!=='jasper-main'||!text)return missing()
      const size=Buffer.byteLength(text)
      if(url.pathname==='/api/fs/stat')return Response.json({size,stamp:'rev-'+size,mtimeMs:100,path})
      if(url.pathname==='/api/fs/download')return new Response(text)
      if(url.pathname==='/api/fs/read-text')return Response.json({text,byteSize:size})
      return missing()
    }
  },base)
}

export const reviseBoard=(app:ElectronApplication)=>app.evaluate(()=>{
  (globalThis as GatewayState).library.set('/Studio/Board.html','<h2>Updated by another client</h2>')
})
export const readBoard=(app:ElectronApplication)=>app.evaluate(()=>{
  const {library,confirmed}=globalThis as GatewayState
  return {live:library.get('/Studio/Board.html'),saved:library.get('/Studio/Board.versions/v2.html'),confirmed}
})
