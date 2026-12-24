import {dialog,type BrowserWindow} from 'electron'
import {approveDevice} from './deviceApproval'

export function terminalAccess(host:()=>BrowserWindow|null,computer:()=>string,readOnly:()=>boolean){
  return {
    computer,
    foreground(){
      const win=host()
      return !!win&&!win.isDestroyed()&&win.isVisible()&&!win.isMinimized()&&win.isFocused()
    },
    confirm(action:'allow'|'disable'|'forget'){
      const win=host()
      if(!win||win.isDestroyed()||!win.isFocused()||readOnly()&&action!=='forget')return false
      const label=computer()
      const [message,detail,button]=action==='allow'
       ? ['Allow Terminal on '+label+'?', 'Anyone who unlocks Terminal can run commands, read files and make changes as the user running Hermes. This permission only applies to this computer.', 'Allow Terminal']
       :action==='forget'
       ? ['Remove Terminal access for '+label+'?', 'This Mac will forget your shell tabs. Disconnected shells may keep running for up to 15 minutes.', 'Remove access']
       : ['Stop requiring device unlock for '+label+'?', 'Anyone using this Mac will be able to open Terminal on that computer. Its contents will still hide when you leave.', 'Turn off lock']
      return dialog.showMessageBoxSync(win,{message,detail,buttons:['Cancel',button],type:'warning',cancelId:0,defaultId:0,noLink:true})===1
    },
    async unlock(){
      await approveDevice('terminal')
      await this.settle()
    },
    // A system prompt may finish just before the app regains focus.
    async settle(){
      for(let n=0;n<15 && !host()?.isFocused();n++)await new Promise(r=>setTimeout(r,40))
    }
  }
}
