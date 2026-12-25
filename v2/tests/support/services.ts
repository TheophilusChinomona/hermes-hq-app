import type {Server} from 'node:http'
import type {Fixture} from './fixture'
type Call={profile:string;path:string;query:URLSearchParams;method:string;body:Record<string,unknown>}
// Simulate the REST service on the same authority and port as the fixture socket.
export class Refused{constructor(readonly status:number,readonly detail:string){}}
export function services(fixture:Fixture,answer:(q:Call)=>unknown){
 const server=(fixture.gateway as unknown as {_server:Server})._server
 const calls:Call[]=[]
 server.removeAllListeners('request')
 server.on('request',async(req,res)=>{
  res.setHeader('Content-Type','application/json')
  const url=new URL(req.url!,'http://localhost')
  const profile=url.searchParams.get('profile')||'default'
  if(req.headers['x-hermes-gateway-ticket']!=='fixture-'+profile||req.headers.origin||req.headers.authorization){
    res.writeHead(403);res.end('{}');return
  }
  const chunks:Buffer[]=[]
  for await (const chunk of req)chunks.push(chunk)
  const call={profile,path:url.pathname,query:url.searchParams,method:req.method!,body:req.headers['content-type']?.startsWith('multipart/')
   ?{form:Buffer.concat(chunks).toString('latin1')}:JSON.parse(Buffer.concat(chunks).toString('utf8')||'{}')}
  calls.push(call)
  try{
   const result=await answer(call)
   if(result instanceof Refused){res.writeHead(result.status);res.end(JSON.stringify({detail:result.detail}))}
   else if(typeof result==='number'||!result){res.writeHead(typeof result==='number'?result:404);res.end('{}')}
   else res.end(JSON.stringify(result))
  }catch(e){fixture.errors.push(String(e));res.writeHead(500);res.end('{}')}
 })
 return calls
}
