import type {GatewayClient} from '../vendor/hermes/node/gateway-client'
import type {CanonicalProfilesResult,ProfilesConfigureResult} from '../vendor/hermes/gateway-contract.generated'
import {record} from '../src/shared/identity'
import {adjustWork,workState,type TileWorkChange,type TileWorkState} from '../src/shared/tileRequests'

// Only a submitted session reference and layout metadata travel between
// clients. Never upload the prompt, file paths, preview decisions or drafts.
export const tileWorkKey='hermes-hq-sync.tileRequests'
export class TileWork{
  private tail=Promise.resolve()
  constructor(private client:()=>Pick<GatewayClient,'request'>){}
  apply(req:TileWorkChange){
    const next=this.tail.then(()=>this.update(req))
    this.tail=next.then(()=>{},()=>{})
    return next
  }
  private async update(req:TileWorkChange):Promise<TileWorkState>{
    const client=this.client()
    for(let i=0;i<3;i++){
      const {profiles}=await client.request<CanonicalProfilesResult>('profiles.list',{include_sessions:false})
      const owner=profiles.find(p=>p.name==='default')??profiles.find(p=>p.is_default)
      if(!owner)throw Error('Connect to the default profile to check tile requests.')
      const raw=owner.ui_meta?.[tileWorkKey]
      const envelope=record(raw)
      if(raw!=null&&(envelope.v!==1||!Array.isArray(record(envelope.data).open)||!Array.isArray(record(envelope.data).closed)))
        throw Error('Update HQ to sync these tile requests.')
      const state=workState(envelope.data)
      const next=adjustWork(state,req)
      if(next===state)return state
      if(!owner.ui_meta_revisions)throw Error('This gateway cannot safely sync tile requests.')
      if(req.action==='add'&&!profiles.some(p=>p.name===req.item.profile))throw Error('The requesting Bot is unavailable.')
      const result=await client.request<ProfilesConfigureResult>('profiles.configure',{
        name:owner.name,ui_meta:{[tileWorkKey]:{v:1,at:Date.now(),by:'HQ Bot',data:next}},
        ui_meta_expected_revisions:{[tileWorkKey]:owner.ui_meta_revisions[tileWorkKey]??0}
      })
      if(result.applied?.ui_meta_conflicts?.[tileWorkKey])continue
      if(!result.ok||!result.applied?.ui_meta)throw Error('Could not sync this tile request.')
      return next
    }
    throw Error('Tile requests changed elsewhere. Refresh and try again.')
  }
}
