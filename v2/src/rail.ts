import {MessageCircle,LayoutGrid,Minus} from 'lucide-react'
import {nativeTools,openNative,type NativeTool} from './native'
import {isGatewayTool} from './shared/gatewayTools'
import {clawPlaces} from './shared/clawSections'
import {settings,get,modal,workProfile,navigate,openAgent,returnToBots} from './store'
import {destinations, type Destination} from './workspace'
import {workRoute} from './shared/gatewayActions'
import {isDivider,isWork,railAvailable,workspaceEntries} from './shared/rail'
import {isOpenClaw} from './shared/availability'
import type {HostInfo} from './shared/types'

// A bundled Workspace can also open another account's tools. More and
// ordinary search should only offer catalogs belonging to this window.
export function marketplaceGroup(host?: HostInfo) {
  if (!isOpenClaw(host)) {
    return {
      heading: 'Marketplace',
      items: [
        { id: 'connect-apps', detail: 'Built-in Connectors and Composio' },
        { id: 'marketplace', detail: 'Nous Research · Built into Hermes' },
      ],
    }
  }
  // A manager may also expose tool reports or custom pages. Only promote
  // it here when the gateway offers discovery or an installed inventory.
  const catalogs = host?.clawCatalogs
  const items = []
  if (catalogs?.skillSearch || catalogs?.skills) {
    const detail = catalogs.skillSearch ? 'ClawHub · Discover new capabilities' : 'Installed skills'
    items.push({ id: 'openclaw:skills', detail })
  }
  if (catalogs?.pluginBrowse || catalogs?.plugins) {
    const detail = catalogs.pluginBrowse ? 'OpenClaw · Extend your gateway' : 'Installed plugins'
    items.push({ id: 'openclaw:plugins', detail })
  }
  return { heading: catalogs?.skillSearch || catalogs?.pluginBrowse ? 'Marketplace' : 'Installed', items }
}

export const appProviders = ['connectors', 'composio'] as const
export function providerDetail(id: (typeof appProviders)[number], connected?: boolean) {
  if (id === 'connectors') return 'Nous Research · Built into Hermes'
  return connected ? 'Project connected' : 'More apps · Uses a project key'
}

export function railItem(id:string){
  if(isDivider(id))return {label:'Separator',icon:Minus}
  if(id==='bots')return {label:'Chat',icon:MessageCircle}
  if(id==='sessions'||isWork(id))return {label:destinations[id].label,icon:destinations[id].icon}
  const label = id === 'marketplace' ? 'Skills & Plugins'
    : id === 'connectors' ? 'Built-in Connectors'
    : workspaceEntries.find(r=>r.id===id)?.title ?? id
  return {label,icon:Object.hasOwn(nativeTools,id)?nativeTools[id as NativeTool]:LayoutGrid,description:id==='gateway'||id==='device-access'||isGatewayTool(id)||(get().host?.engine==='openclaw'&&Object.hasOwn(clawPlaces,id))?label:label+' · HQ Workspace'}
}
export function openWorkRoute(route: NonNullable<ReturnType<typeof workRoute>>, profile?: string) {
  if ('section' in route) return openAgent('system', route.section, profile || workProfile())
  return navigate(route.page, profile)
}

export function openWork(page: Destination, profile?: string) {
  const route = workRoute(get().host, page)
  if (route) return openWorkRoute(route, profile)
}

export function openRail(id:string){
 if(isDivider(id)||!railAvailable(id,get().host))return
 if(id==='device-access')return settings('Device Access')
 if(isGatewayTool(id))return modal(id,workProfile())
 if(get().host?.engine==='openclaw'&&Object.hasOwn(clawPlaces,id))return openAgent('system',clawPlaces[id],workProfile())
 if(isWork(id))return openWork(id)
 if(id==='bots')return returnToBots()
 if(id==='sessions')return navigate(id)
 openNative(id)
}
