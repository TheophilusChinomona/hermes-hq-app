import type { TaskPage } from '../shared/taskActions'

// Read the public task_page.py template as inert data. No node, attribute,
// URL, style or event from the gateway is ever mounted in the application.
export function taskPageData(page: TaskPage & { remotePage?: string }): TaskPage {
  if (!page.remotePage) return page
  const template = document.createElement('template')
  template.innerHTML = page.remotePage
  const content = template.content
  content.querySelectorAll('script,style,template,iframe,object').forEach(node => node.remove())
  const text = (node: Element | null) => node?.textContent?.trim() || ''
  const blocks = Array.from(content.querySelectorAll('section:not([class])')).slice(0, 100).map(section => {
    const table = section.querySelector(':scope > .card:not(.prose) table')
    const prose = section.querySelector(':scope > .prose')
    return {
      title: text(section.querySelector(':scope > h2')),
      text: prose ? Array.from(prose.children, text).join('\n') || text(prose) : '',
      numbers: Array.from(section.querySelectorAll(':scope > .numbers > .card'), tile => ({
        label: text(tile.querySelector('span')), value: text(tile.querySelector('b')), note: text(tile.querySelector('.small')),
      })),
      table: table ? {
        columns: Array.from(table.querySelectorAll('thead th'), text),
        rows: Array.from(table.querySelectorAll('tbody tr'), row => Array.from(row.querySelectorAll('td'), text)),
      } : undefined,
    }
  })
  return {
    summary: text(content.querySelector('.summary')) || page.summary,
    next: text(content.querySelector('.next > span:last-child')) || page.next,
    blocks,
  }
}
