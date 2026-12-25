import { uiText } from '../shared/localization'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { moveCell, orderedRows, type Grid, type Sort } from './tableGrid'
import { Copy } from 'lucide-react'
import { parseTable, tableText } from '../shared/delimited'
import { readSheets, type Sheet } from '../shared/workbook'
import { searchText } from '../shared/searchText'
import { codeLanguage, colorable } from '../shared/codeFiles'
import { Button, copy, Feedback, highlightMatch, useResource } from './ui'

export function WorkbookPreview({ data }: { data: string }) {
  const sheets = useResource(() => readSheets(data), [data])
  if (!sheets.value)
    return (
      <Feedback
        loading={sheets.loading}
        error={
          sheets.error &&
          'No workbook preview. The file may be too large, damaged or encrypted. Save a copy to open it in your spreadsheet app.'
        }
      />
    )
  return <FileTable sheets={sheets.value} />
}

export function TablePreview({ name, text }: { name: string; text: string }) {
  const data = useMemo(
    () => (/\.(csv|tsv)$/i.test(name) ? parseTable(text, /\.tsv$/i.test(name) ? '\t' : ',') : undefined),
    [name, text],
  )
  if (!data)
    return (
      <>
        <button className="secondary" onClick={() => void copy(text)}>
          {uiText("Copy text")}
        </button>
        <CodeText name={name} text={text} />
      </>
    )
  return <FileTable table={data} text={text} />
}

// The words show at once. A code file takes its colours a moment later.
function CodeText({ name, text }: { name: string; text: string }) {
  const [colors, show] = useState<{ name: string; text: string; html?: string }>()
  useEffect(() => {
    if (!codeLanguage(name) || !colorable(text)) return
    let active = true
    void import('./codeColors')
      .then(({ colored }) => { if (active) show({ name, text, html: colored(name, text) }) })
      .catch(() => {}) // Plain text is still the whole file.
    return () => { active = false }
  }, [name, text])
  const html = colors?.name === name && colors.text === text ? colors.html : undefined
  return <pre className="code-file">{html ? <code dangerouslySetInnerHTML={{ __html: html }} /> : <code>{text}</code>}</pre>
}

type GridProps = {
  data: Grid
  rows: number[]
  firstRow: number
  limit: number
  query: string
  sort?: Sort
  order: (sort?: Sort) => void
}

function TableGrid({ data, rows, firstRow, limit, query, sort, order }: GridProps) {
  const scroll = useRef<HTMLDivElement>(null)
  // Keep the full heading in the table, without repeating a long value in
  // the accessible name of every single data cell.
  const headings = data.header.map((name, i) => {
    if (!name) return 'column ' + (i + 1)
    return name.length > 80 ? name.slice(0, 80) + '…' : name
  })
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
  }, [rows])
  useLayoutEffect(() => {
    const table = scroll.current!.querySelector('table')!
    // Arrow keys reach every cell. Tab enters the grid and stops at cells
    // that need independent scrolling, even after a resize or a filter.
    const update = () => {
      const buttons = table.querySelectorAll<HTMLButtonElement>('th button, .copy-cell')
      buttons.forEach((button, i) => {
        const tabIndex = i === 0 || button.scrollHeight > button.clientHeight ? 0 : -1
        if (button.tabIndex !== tabIndex) button.tabIndex = tabIndex
      })
    }
    const observer = new ResizeObserver(update)
    observer.observe(table)
    update()
    return () => observer.disconnect()
  }, [rows, limit])
  useLayoutEffect(() => {
    const grid = scroll.current
    if (!grid || !query) return
    // Reveal matches near the end of a long cell without stealing input focus.
    const matches = Array.from(grid.querySelectorAll('mark'), (mark) => {
      const cell = mark.parentElement!
      return { cell, offset: mark.offsetTop - cell.clientHeight / 2 }
    })
    for (const { cell, offset } of matches) cell.scrollTop = Math.max(0, offset)
    const first = matches[0]?.cell
    if (first) {
      const bounds = grid.getBoundingClientRect()
      const cell = first.getBoundingClientRect()
      if (cell.left < bounds.left || cell.right > bounds.right)
        grid.scrollLeft += cell.left - bounds.left - (bounds.width - cell.width) / 2
    }
    return () => {
      for (const { cell } of matches) cell.scrollTop = 0
    }
  }, [rows, query, limit])
  function toggle(column: number) {
    if (sort?.column !== column) order({ column, ascending: true })
    else if (sort.ascending) order({ column, ascending: false })
    else order()
  }

  return (
    <div className="table-scroll" role="region" aria-label={uiText("File rows")} ref={scroll}>
      <table
        onKeyDown={moveCell}
        aria-description={uiText("Use arrow keys to move, Page Up and Page Down to read long cells, and Return to copy a cell.")}
      >
        <thead>
          <tr>
            <th scope="col" aria-label={uiText("Original row number")}>
              #
            </th>
            {data.header.map((col, i) => {
              const active = sort?.column === i
              return (
                <th
                  key={i}
                  scope="col"
                  aria-sort={!active ? 'none' : sort.ascending ? 'ascending' : 'descending'}
                >
                  <button tabIndex={i === 0 ? 0 : -1} title={uiText("Sort column")} onClick={() => toggle(i)}>
                    {col || 'Column ' + (i + 1)}
                    {active ? (sort.ascending ? ' ↑' : ' ↓') : ''}
                  </button>
                </th>
              )
            })}
            <th scope="col">{uiText("Copy")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((index) => {
            const row = data.rows[index]
            const number = index + firstRow
            return (
              <tr key={index}>
                <th scope="row">{number}</th>
                {row.map((cell, i) => (
                  <td key={i}>
                    <button
                      className="copy-cell"
                      title={uiText("Copy cell")}
                      tabIndex={-1}
                      aria-label={'Copy ' + headings[i] + ' in row ' + number + ' · ' + (cell || 'Empty')}
                      onClick={() => void copy(cell)}
                    >
                      {highlightMatch(cell || ' ', query)}
                    </button>
                  </td>
                ))}
                <td>
                  <Button
                    label={'Copy row ' + number}
                    tabIndex={-1}
                    icon={Copy}
                    onClick={() => void copy(tableText([row]))}
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function FileTable(props: { table: Grid; text: string } | { sheets: Sheet[] }) {
  const [at, select] = useState(0)
  const [filter, search] = useState('')
  const [raw, setRaw] = useState(false)
  const [sort, order] = useState<Sort>()
  const [limit, show] = useState(100)
  const sheet = 'sheets' in props ? props.sheets[at] : undefined
  const data = 'table' in props ? props.table : props.sheets[at]
  const query = searchText(filter.trim())
  const rows = useMemo(() => orderedRows(data, query, sort), [data, query, sort])
  const original = () => tableText([data.header, ...data.rows])
  const shown = (separator: ',' | '\t') =>
    tableText([data.header, ...rows.map((i) => data.rows[i])], separator)
  const source = raw ? ('text' in props ? props.text : original()) : ''
  const empty = !data.header.length

  return (
    <div className="file-table">
      <div className="file-tools">
        {'sheets' in props && (
          <select
            className="field"
            aria-label={uiText("Sheet")}
            title={sheet?.name}
            value={at}
            onChange={(e) => {
              select(Number(e.target.value))
              search('')
              setRaw(false)
              order(undefined)
              show(100)
            }}
          >
            {props.sheets.map((s, i) => (
              <option key={i} value={i}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        {!empty && (
          <button className="secondary" onClick={() => setRaw(!raw)}>
            {raw ? uiText("Show table") : uiText("Show text")}
          </button>
        )}
        {!empty && !raw && (
          <input
            className="field"
            type="search"
            value={filter}
            aria-label={uiText("Filter rows")}
            placeholder={uiText("Filter rows")}
            onChange={(e) => {
              search(e.target.value)
              show(100)
            }}
          />
        )}
      </div>
      {empty ? (
        <p className="hint" role="status">
          {uiText("This sheet is empty.")}
        </p>
      ) : (
        <>
          {sheet && (sheet.wide || sheet.rows.length < sheet.total) && (
            <p className="hint">
              Showing {sheet.rows.length} of {sheet.total} rows{sheet.wide ? ' and the first 80 columns' : ''}
              . Copy includes the preview only.
            </p>
          )}
          {raw ? (
            <pre>{source}</pre>
          ) : (
            <>
              <TableGrid
                key={at}
                data={data}
                rows={rows}
                firstRow={sheet ? 2 : 1}
                limit={limit}
                query={query}
                sort={sort}
                order={order}
              />
              <p className="hint" role="status">
                {query && !rows.length
                  ? uiText("No matching rows")
                  : rows.length + ' of ' + data.rows.length + (data.rows.length === 1 ? ' row' : ' rows')}
              </p>
              {rows.length > limit && (
                <button className="secondary" onClick={() => show(limit + 100)}>
                  {uiText("Show more rows")}
                </button>
              )}
            </>
          )}
          <div className="file-tools">
            <button className="secondary" onClick={() => void copy(raw ? source : shown('\t'))}>
              {raw ? uiText("Copy text") : query ? uiText("Copy filtered rows") : uiText("Copy table")}
            </button>
            {!raw && (
              <button className="secondary" onClick={() => void copy(shown(','))}>
                {uiText("Copy CSV")}
              </button>
            )}
            {!raw && (
              <button className="secondary" onClick={() => void copy(original())}>
                {uiText("Copy original order")}
              </button>
            )}
            {!raw && sort && (
              <button className="secondary" onClick={() => order(undefined)}>
                {uiText("Clear sort")}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  )
}
