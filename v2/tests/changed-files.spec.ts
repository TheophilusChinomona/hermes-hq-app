import { git } from './support/platform'
import {test,expect} from './support/fixture'
import {join} from 'node:path'
import {mkdir,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'

test.use({withAgent:true})
test('the final change summary opens a selected Git diff and leaves the other files and draft intact',async({hq:{page,app,server,dir,resize}})=>{
  const cwd=join(dir,'Studio')
  await mkdir(join(cwd,'Samples'),{recursive:true})
  await writeFile(join(cwd,'Samples','finish.md'),'Oak\n')
  await writeFile(join(cwd,'notes.txt'),'Independent notes')
  execFileSync(git,['init','-q'],{cwd})
  execFileSync(git,['add','Samples/finish.md'],{cwd})
  await writeFile(join(cwd,'Samples','finish.md'),'Oak\nAsh\n')
  await app.evaluate(({dialog},path)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:[path]})},cwd)
  const rows=server.threads.get('jasper-main')!
  rows.push({role:'user',text:'Update the sample list',row_id:310},
    ...['@@ -0 +1 @@\n+Oak','@@ -1 +1,2 @@\n Oak\n+Ash'].map((diff,i)=>({
      role:'tool',row_id:311+i,tool_call_id:'edit-'+i,name:'edit_file',args:{path:'Samples/finish.md'},text:JSON.stringify({ok:true,diff})
    })),{role:'assistant',text:'Both samples are now listed.',row_id:313})
  await page.getByTitle('Jasper',{exact:true}).click()
  await resize(520,500)
  const composer=page.locator('#composer')
  await composer.fill('Keep these notes')
  const card=page.getByRole('article',{name:'Changed files'})
  await expect(card).toContainText('1 file changed')
  await expect(card).toContainText('+2')
  await card.getByRole('button',{name:/1 file changed/}).press('Enter')
  await expect(card).toContainText('2 edits')
  await expect(card).toContainText('+Oak')
  await expect(card).toContainText('+Ash')
  await card.screenshot({path:'test-results/changes-dark.png',scale:'css'})
  await page.emulateMedia({colorScheme:'light',reducedMotion:'reduce'})
  await card.screenshot({path:'test-results/changes-light.png',scale:'css'})
  await card.getByRole('button',{name:'Open current changes for Samples/finish.md'}).click()
  const files=page.locator('.workspace-files')
  await expect(files.getByLabel('Working tree diff',{exact:true})).toContainText('+Ash')
  await expect(files.getByLabel('Staged diff',{exact:true})).toContainText('+Oak')
  await files.getByRole('button',{name:'Back to changes'}).click()
  await expect(files).toContainText('notes.txt')
  await files.getByLabel('Folder view').selectOption('files')
  await expect(files.getByRole('button',{name:'notes.txt'})).toBeVisible()
  await page.locator('.place-bar').getByRole('button',{name:'Chat'}).click()
  await expect(composer).toHaveValue('Keep these notes')
  expect(server.calls.some(c=>c.method==='prompt.submit')).toBe(false)
})
