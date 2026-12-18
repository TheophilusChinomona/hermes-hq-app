import type {Fixture} from './fixture'
export function catalog(server:Fixture) {
  const base=server.answer.bind(server)
  let active='studio',effort='low',speed='normal',access='0',mode='manual',revision=1
  const confirm='a'.repeat(64)
  server.answer=(profile,method,q)=>{
    if(profile!=='jasper')return base(profile,method,q)
    if(method==='session.resume'){
      const snap=base(profile,method,q) as {info:Record<string,unknown>}
      return {...snap,revision,stored_session_id:'studio-record',info:{...snap.info,desktop_protocol:'hermes-gateway-v1',model:active,reasoning_effort:effort,cwd:'/Studio',branch:'sample',context_length:128000}}
    }
    if(method==='config.get'){
      if(q.key==='service_tier')return {value:speed,options:['normal','fast']}
      if(q.key==='yolo')return {value:access,scope:'session'}
      if(q.key==='approvals.mode')return {value:mode}
    }
    if(method==='config.set'){
      if(q.key==='service_tier')speed=q.value
      else if(q.key==='yolo')access=q.value
      else if(q.key==='approvals.mode')mode=q.value
      else return base(profile,method,q)
      return {value:q.value,key:q.key,scope:q.key==='approvals.mode'?'global':'session'}
    }
    if(method==='model.options')return {provider:'fixture',model:active,providers:[{
      name:'Local',slug:'fixture',models:['studio','review','draft'],capabilities:Object.fromEntries(['studio','review'].map(m=>[m,{fast:true,context_window:128000,reasoning:true,reasoning_efforts:['low','high']}])) ,
      pricing:{studio:{input:'2',output:'8',free:false},draft:{free:true,input:'0',output:'0'}}
    }]}
    if(method==='session.mutate'&&q.operation==='model'){
      if(q.expected_revision!==revision)throw Error('Stale revision')
      const shared={operation:'model',session_id:q.session_id}
      if(q.payload.model==='review'&&q.payload.confirm!==confirm)return {...shared,confirm_required:true,confirm_message:'This model costs more.',confirm}
      active=q.payload.model==='reset'?'studio':q.payload.model
      effort=q.payload.reasoning||'low'
      return {...shared,model:active,revision:++revision,provider:'fixture'}
    }
    return base(profile,method,q)
  }
}
