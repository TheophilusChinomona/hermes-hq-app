import {randomUUID} from 'node:crypto'
import type {CanonicalSnapshot, SessionMutateResult} from '../vendor/hermes/gateway-contract.generated'
import type {GatewayClient} from '../vendor/hermes/node/gateway-client'

type Request = {title:string; request_id:string; hidden:true; follow_profile_config:true}
const changed = 'The task or group chat could not be confirmed. Nothing was sent.'

// Some Hermes clients accept hidden at creation. Others reject that option
// locally before dispatch. In the latter case create an empty, untitled chat
// and persist both the name and visibility in one revision-checked operation.
// Never retry a timed-out or otherwise ambiguous creation.
export async function createOwnedChat(
  client:Pick<GatewayClient,'request'>, profile:string, request:Request, check:()=>void, reopen=false,
) {
  let fresh:CanonicalSnapshot
  try {
    fresh=await client.request<CanonicalSnapshot>('session.create',request)
  } catch (error) {
    if (!(error instanceof Error) || !/^gateway does not support (?:these session|TUI launch) options: hidden$/.test(error.message)) throw error
    check()
    const {hidden:_hidden,title,...params}=request
    const empty=await client.request<CanonicalSnapshot>('session.create',params)
    check()
    const sid=empty.session_id
    if (!sid || (empty.stored_session_id && empty.stored_session_id!==sid) ||
        (empty.info?.profile_name && empty.info.profile_name!==profile) ||
        (empty.info?.title && empty.info.title!==title) || empty.info?.archived ||
        empty.running || empty.message_count!==0 || empty.messages?.length || empty.open_requests?.length ||
        empty.prompts?.length || empty.pending?.length || !Number.isSafeInteger(empty.revision) ||
        !Number.isSafeInteger(empty.execution_generation)) throw Error(changed)
    const receipt=await client.request<SessionMutateResult>('session.mutate',{
      session_id:sid, request_id:randomUUID(), operation:'sidebar',
      expected_revision:empty.revision, expected_generation:empty.execution_generation,
      payload:{title,hidden:true},
    })
    check()
    if (receipt.session_id!==sid || receipt.operation!=='sidebar' || receipt.hidden!==true ||
        receipt.title!==title || !Number.isSafeInteger(receipt.revision)) throw Error(changed)
    fresh=await client.request<CanonicalSnapshot>('session.resume',{session_id:sid,omit_messages:true})
    if (fresh.session_id!==sid || fresh.revision!==receipt.revision ||
        fresh.execution_generation!==empty.execution_generation || fresh.info?.title!==title) throw Error(changed)
  }
  check()
  // A goal's title names one chat for good. A gateway that already has it answers with that chat.
  const known=reopen && fresh.info?.title===request.title && fresh.info.profile_name===profile
  if (!fresh.session_id || (fresh.info?.profile_name && fresh.info.profile_name!==profile) ||
      (fresh.info?.title && fresh.info.title!==request.title) || fresh.info?.archived || (fresh.info && 'hidden' in fresh.info && fresh.info.hidden===false) ||
      !known && (fresh.running || fresh.message_count!==0 || fresh.messages?.length || fresh.pending?.length ||
      fresh.prompts?.length || fresh.open_requests?.length)) throw Error(changed)
  return fresh
}
