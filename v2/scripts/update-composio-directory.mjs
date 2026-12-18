// Refresh the offline name index explicitly. Setup and sign-in always use the live project.
import { writeFile } from 'node:fs/promises'

const response = await fetch('https://docs.composio.dev/toolkits.md')
if (!response.ok) throw Error('Could not read the public Composio directory.')
const source = await response.text()
const count = Number(source.match(/supports (\d+) toolkits/)?.[1])
const names = new Map()
for (const [, name, slug] of source.matchAll(/^\| \[(.+?)\]\(\/toolkits\/([\w.-]+)\.md\) \| /gm)) {
  names.set(slug, name)
}
if (!count || names.size !== count) throw Error('Check the Composio directory format before updating.')
await writeFile(
  new URL('../src/shared/composioDirectory.json', import.meta.url),
  JSON.stringify(Object.fromEntries(names), null, 2) + '\n',
)
