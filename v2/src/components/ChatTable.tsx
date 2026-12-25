import { uiText } from '../shared/localization'
import {useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react'
import {ArrowDown, ArrowUp, ArrowUpDown, Copy, Download, ExternalLink, FileText, Maximize2, Share} from 'lucide-react'
import {replyCSV,replyMarkdown,type ColumnAlignment} from '../shared/replyTable'
import {searchText} from '../shared/searchText'
import {get,openWebLink,toast,useHQ} from '../store'
import {moveCell,orderedRows,type Sort} from './tableGrid'
import {anchor,Button,copy,Dialog,highlightMatch,keyboardContext,Menu,menuGroups,type MenuPoint} from './ui'
import './richText.css'

type CellLink={label:string;web:boolean;open:()=>void}
type Snapshot={header:string[];rows:string[][];links:CellLink[][][];alignments:ColumnAlignment[];title:string}

// Capture only what this table displays. Links keep their captions, and an
// incoming token cannot change the cell under the pointer in the open view.
function readTable(table:HTMLTableElement):Snapshot{
  const [header=[],...rows]=Array.from(table.rows,row=>Array.from(row.cells,cell=>
    cell.innerText.replace(/[\t\r\n]+/g,' ').trim()))
  // A link in the open view does what it does in the reply, and keeps its checks.
  const links=Array.from(table.rows).slice(1).map(row=>Array.from(row.cells,cell=>
    Array.from(cell.querySelectorAll<HTMLAnchorElement>('a[href]'),link=>({label:link.innerText.trim()||link.href,web:/^https?:$/.test(link.protocol),open:()=>{
      if(link.isConnected)link.click()
      else if(/^https?:$/.test(link.protocol))openWebLink(link.href)
    }}))))
  const alignments=Array.from(table.rows[0]?.cells ?? [],(cell):ColumnAlignment=>{
    const align=cell.align || cell.style.textAlign
    return align==='center'||align==='right'?align:'left'
  })
  const previous=table.closest('.message-table')?.previousElementSibling
  const label=previous?.matches('p,h1,h2,h3,h4,h5,h6') ? previous.textContent?.trim() : ''
  const title=label&&label.length<=80&&(label.endsWith(':')||previous?.tagName.startsWith('H'))?label.replace(/:$/,''):''
  return {header,rows,links,alignments,title}
}
export function ChatTable({children}:{children:ReactNode}){
  const table=useRef<HTMLTableElement>(null)
  const [data,open]=useState<Snapshot>()
  return <div className="message-table" data-keep-history={!!data || undefined}>
    <div className="table-scroll"><table ref={table}>{children}</table></div>
    <button className="table-expand" onClick={()=>{if(table.current)open(readTable(table.current))}}>
      <Maximize2 size={13} aria-hidden="true"/> {uiText("Expand table")}
    </button>
    {data&&<WorkingTable data={data} close={()=>open(undefined)}/>}
  </div>
}

function WorkingTable({data,close}:{data:Snapshot;close:()=>void}){
  const {header,rows,links,alignments}=data
  const mac=useHQ(s=>s.host?.platform==='darwin')
  const [sort,order]=useState<Sort>()
  const [fit,wrap]=useState(true)
  const [selected,track]=useState<{row:number;cell:number}>()
  const [menu,showMenu]=useState<MenuPoint & {cell?:boolean}>()
  const [filter,search]=useState('')
  const [limit,show]=useState(200)
  const grid=useRef<HTMLDivElement>(null)
  const query=searchText(filter.trim())
  const list=useMemo(()=>orderedRows(data,query,sort,true),[data,query,sort])
  const cell=selected&&list.includes(selected.row)?selected:undefined
  const column=(i:number)=>header[i]||'Column '+(i+1)
  const shown=()=>[header,...list.map(i=>rows[i])]
  const tsv=()=>shown().map(row=>row.join('\t')).join('\n')
  const copyItems=cell?[
    {label:uiText("Copy cell"),action:()=>void copy(rows[cell.row][cell.cell])},
    {label:uiText("Copy row"),action:()=>void copy(rows[cell.row].join('\t'))},
    {label:uiText("Copy column"),action:()=>void copy([column(cell.cell),...list.map(i=>rows[i][cell.cell])].join('\n'))}
  ]:[]
  const cellLinks=cell?links[cell.row]?.[cell.cell]??[]:[]
  const follow=(link:CellLink)=>{
    // A page beside the chat stays hidden while the table is in front of it.
    if(link.web&&get().prefs.openLinksIn==='chat')close()
    link.open()
  }
  const linkItems=!cellLinks.length?[]:[{label:uiText("Open Link"),icon:ExternalLink,
    ...(cellLinks.length===1?{action:()=>follow(cellLinks[0])}:{sub:cellLinks.map(link=>({label:link.label,action:()=>follow(link)}))})}]
  const shareItems=menuGroups([
    {label:uiText("Copy as Markdown"),icon:FileText,action:()=>void copy(replyMarkdown(shown(),alignments))},
    {label:uiText("Copy as CSV"),icon:Copy,action:()=>void copy(replyCSV(shown()))}
  ],[
    {label:uiText("Save CSV file…"),icon:Download,action:()=>void window.hq.call('export',{name:'Table.csv',content:replyCSV(shown())})
      .then(saved=>{if(saved)toast('Table saved')}).catch(toast)},
    ...(mac?[{label:uiText("Share CSV file…"),icon:Share,action:()=>void window.hq.call('shareTable',{rows:shown()}).catch(toast)}]:[])
  ])
  useLayoutEffect(()=>{
    const el=grid.current
    const number=el?.querySelector('th')
    const first=number?.nextElementSibling
    if(!el||!number||!first)return
    const measure=()=>{
      const gutter=number.getBoundingClientRect().width
      const width=first.getBoundingClientRect().width
      // Only pin the first value if it leaves room to read the other columns.
      const frozen=el.scrollWidth>el.clientWidth+1&&gutter+width<=el.clientWidth*.55
      el.dataset.frozen=String(frozen)
      el.style.setProperty('--row-gutter',gutter+'px')
      el.style.scrollPaddingInlineStart=(gutter+(frozen?width:0))+'px'
      el.style.scrollPaddingTop=number.getBoundingClientRect().height+'px'
    }
    const observer=new ResizeObserver(measure)
    observer.observe(el)
    observer.observe(first)
    observer.observe(number)
    measure()
    return ()=>observer.disconnect()
  },[fit,list,limit])
  useLayoutEffect(()=>{
    if (grid.current) grid.current.scrollLeft = 0
  },[fit,query])
  return <Dialog className="chat-table" header label={data.title||uiText("Table")} onClose={close}>
    <div className="rich-toolbar">
      <input className="field" type="search" aria-label={uiText("Filter table")} placeholder={uiText("Filter rows")} value={filter} data-focus onChange={e=>search(e.target.value)}/>
      <span>{list.length===1?'1 row':list.length+' rows'}</span>
      <button className="secondary" aria-pressed={fit} onClick={()=>wrap(!fit)}>{uiText("Fit columns")}</button>
      <button className="secondary" onClick={()=>void copy(tsv())}><Copy size={14}/> {uiText("Copy TSV")}</button>
      <Button plain icon={Share} label={uiText("Share table")} aria-haspopup="menu" aria-expanded={!!menu&&!menu.cell}
        onClick={event=>showMenu(anchor(event,false,true))}/>
    </div>
    <div className="working-grid" ref={grid} tabIndex={0} role="region" aria-label={uiText("Table contents")}>
      <table onKeyDown={moveCell} aria-description={uiText("Use arrow keys to move. Press Return to track a cell or Shift+F10 for copy options.")} className={fit?'wrap':''} style={{minWidth:fit?Math.max(310,header.length*84):undefined}}>
        <thead><tr>
          <th scope="col" aria-label={uiText("Original row number")}>#</th>
          {header.map((_,i)=>{
            const here=sort?.column===i
            const Icon=here?(sort.ascending?ArrowUp:ArrowDown):ArrowUpDown
            return <th scope="col" key={i} aria-sort={here?(sort.ascending?'ascending':'descending'):'none'}>
              <button tabIndex={i===0?0:-1} aria-label={'Sort by '+column(i)} onClick={()=>order(!here?{column:i,ascending:true}:sort.ascending?{column:i,ascending:false}:undefined)}>{column(i)} <Icon size={14}/></button>
            </th>
          })}
        </tr></thead>
        <tbody>
          {list.slice(0,limit).map(i=><tr key={i} data-tracked={cell?.row===i}>
            <th scope="row">{i+1}</th>
            {rows[i].map((v,c)=><td key={c} data-align={alignments[c]} data-linked={!!links[i]?.[c]?.length||undefined}><button tabIndex={-1} aria-label={'Row '+(i+1)+', '+column(c)+': '+(v||'Empty')}
              aria-pressed={cell?.row===i&&cell.cell===c}
              onKeyDown={keyboardContext}
              onContextMenu={event=>{
                event.preventDefault()
                event.stopPropagation()
                track({row:i,cell:c})
                showMenu({...anchor(event),cell:true})
              }}
              onClick={()=>track({row:i,cell:c})}><span>{v?highlightMatch(v,query):'—'}</span></button></td>)}
          </tr>)}
        </tbody>
      </table>
      {!list.length&&<p className="empty-table">{uiText("No matching rows")}</p>}
      {list.length>limit&&<button className="secondary" onClick={()=>show(limit+200)}>{uiText("Show more rows")}</button>}
    </div>
    <div className="rich-toolbar table-tools">
      {cell?<><strong>{uiText("Row")} {cell.row+1}</strong>
        {cellLinks.length===1&&<button className="secondary" onClick={()=>follow(cellLinks[0])}><ExternalLink size={14}/> {uiText("Open Link")}</button>}
        {copyItems.map(item=><button className="secondary" key={item.label} onClick={item.action}>{item.label}</button>)}</>:
        <span>{uiText("Select a cell to track its row or copy a value.")}</span>}
    </div>
    {menu&&<Menu at={menu} items={menu.cell?menuGroups(linkItems,copyItems):shareItems} close={()=>showMenu(undefined)}/>}
  </Dialog>
}
