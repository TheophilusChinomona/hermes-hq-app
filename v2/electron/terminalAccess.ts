import { say } from './dialogText'
import { onThisComputer } from '../src/shared/computer'
import {dialog,type BrowserWindow} from 'electron'
import {approveDevice} from './deviceApproval'
import {waitForFocus} from './focusWait'

export function terminalAccess(host:()=>BrowserWindow|null,computer:()=>string,readOnly:()=>boolean){
  const canUnlock = () => process.platform !== 'linux' || !!process.env.HQ_BOT_TEST_HOME
  return {
    computer,
    canUnlock,
    foreground(){
      const win=host()
      return !!win&&!win.isDestroyed()&&win.isVisible()&&!win.isMinimized()&&win.isFocused()
    },
    confirm(action:'allow'|'disable'|'forget'){
      const win=host()
      if(!win||win.isDestroyed()||!win.isFocused()||readOnly()&&action!=='forget')return false
      const label=computer()
      const [message,detail,button]=action==='allow'
       ? [say('Allow Terminal on %@?',label), 'Anyone who unlocks Terminal can run commands, read files and make changes as the user running Hermes. This permission only applies to this computer.', 'Allow Terminal']
       :action==='forget'
       ? [say('Remove Terminal access for %@?',label), onThisComputer('This Mac will forget your shell tabs. Disconnected shells may keep running for up to 15 minutes.', process.platform), 'Remove access']
       : [say('Stop requiring device unlock for %@?',label), onThisComputer('Anyone using this Mac will be able to open Terminal on that computer. Its contents will still hide when you leave.', process.platform), 'Turn off lock']
      return dialog.showMessageBoxSync(win,{message,detail:say(detail),buttons:[say('Cancel'),say(button)],type:'warning',cancelId:0,defaultId:0,noLink:true})===1
    },
    async unlock(){
      if (!canUnlock()) return
      await approveDevice('terminal')
      await this.settle()
    },
    // A system prompt may finish just before the app regains focus.
    async settle(){
      await waitForFocus(() => !!host()?.isFocused())
    }
  }
}
