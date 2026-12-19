// A preview only. The ZIP stays in memory. XML relationships are looked up in
// this archive and formula cells display only their cached value.
export type Sheet = {
  name: string
  header: string[]
  rows: string[][]
  // Unformatted values let dates, currency and percentages sort numerically.
  numbers: number[][]
  total: number
  wide: boolean
}
type Part={start:number;length:number;size:number;method:number;crc:number}
const damaged='This workbook is damaged, encrypted or unsupported. Open the original file to inspect it.'
const large='This workbook is too large to preview. Save a copy to open it in a spreadsheet app.'
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1
  return n>>>0
})
function crc32(bytes:Uint8Array){
  let sum=0xffffffff
  for(const n of bytes)sum=crcTable[(sum^n)&255]^(sum>>>8)
  return (sum^0xffffffff)>>>0
}
export function workbookParts(bytes:Uint8Array){
  if(bytes.length>24*1024*1024)throw Error(large)
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  const u32=(i:number)=>view.getUint32(i,true)
  const u16=(i:number)=>view.getUint16(i,true)
  const decoder=new TextDecoder('utf-8',{fatal:true})
  const parts=new Map<string,Part>()
  let end=bytes.length-22
  while(end>=Math.max(0,bytes.length-65557)&&u32(end)!==0x06054b50)end--
  if(end<0||u32(end)!==0x06054b50||end+22+u16(end+20)!==bytes.length||
     u16(end+4)||u16(end+6)||u16(end+8)!==u16(end+10))throw Error(damaged)
  let at=u32(end+16),budget=32000000
  if(u16(end+10)>4096||at+u32(end+12)!==end)throw Error(damaged)
  for(let n=0;n<u16(end+10);n++){
    if(at+46>end||u32(at)!==0x02014b50||u16(at+8)&1)throw Error(damaged)
    const method=u16(at+10),crc=u32(at+16),length=u32(at+20),size=u32(at+24)
    const nameLength=u16(at+28),local=u32(at+42)
    const name=decoder.decode(bytes.subarray(at+46,at+46+nameLength))
    if(!name||name.startsWith('/')||name.split('/').includes('..')||/[\\\x00]/.test(name)||parts.has(name)||
       local+30>end||u32(local)!==0x04034b50||u16(local+6)&1||u16(local+8)!==method||u16(local+26)!==nameLength||
       name!==decoder.decode(bytes.subarray(local+30,local+30+nameLength)))throw Error(damaged)
    const start=local+30+nameLength+u16(local+28)
    if(start+length>u32(end+16))throw Error(damaged)
    parts.set(name,{start,length,size,method,crc})
    at+=46+nameLength+u16(at+30)+u16(at+32)
  }
  if(at!==end)throw Error(damaged)
  return async(name:string)=>{
    const p=parts.get(name)
    if(!p)return
    if(p.size>16000000||(budget-=p.size)<0)throw Error(large)
    const raw=bytes.slice(p.start,p.start+p.length)
    let plain:Uint8Array
    if(p.method===0)plain=raw
    else if(p.method===8){
      const reader=new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
      const buf=new Uint8Array(p.size)
      let offset=0
      for(;;){
        const {done,value}=await reader.read()
        if(done)break
        if(offset+value.length>buf.length){await reader.cancel();throw Error(damaged)}
        buf.set(value,offset);offset+=value.length
      }
      plain=buf.subarray(0,offset)
    }else throw Error(damaged)
    if(plain.length!==p.size||crc32(plain)!==p.crc)throw Error(damaged)
    const source=decoder.decode(plain)
    if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source))throw Error(damaged)
    return source
  }
}

const cached = new Map<string, Intl.NumberFormat>()
const dates = new Map<string, Intl.DateTimeFormat>()
// A total such as [h]:mm counts past a day. It is not a time of day.
function duration(n: number, unit: string, rest: string) {
  const seconds = Math.round(Math.abs(n) * 86400)
  const pad = (v: number) => String(v).padStart(2, '0')
  const minutes = Math.floor(seconds / 60)
  const parts =
    unit === 's'
      ? [String(seconds)]
      : unit === 'm'
        ? [String(minutes), ...(/s/i.test(rest) ? [pad(seconds % 60)] : [])]
        : [
            String(Math.floor(minutes / 60)),
            ...(/[ms]/i.test(rest) ? [pad(minutes % 60)] : []),
            ...(/s/i.test(rest) ? [pad(seconds % 60)] : []),
          ]
  return (n < 0 && seconds ? '-' : '') + parts.join(':')
}
// Excel writes a currency as a literal, a quoted symbol or a [$€-407] token.
// Keep its own symbol and side. The locale number in a token is not a digit.
function currency(section: string) {
  // Read whole literals in order. A closing quote never opens the next one.
  const tokens = section.matchAll(/\[\$([^\]-]+)(?:-[^\]]*)?\]|\[[^\]]*\]|"([^"]*)"|\\(.)|[_*].|([$€¥£₹])/g)
  const found = [...tokens].find((t) => t[1] || /[$€¥£₹]/.test(t[2] ?? t[3] ?? t[4] ?? ''))
  const label = (found?.[1] ?? found?.[2] ?? found?.[3] ?? found?.[4] ?? '').trim()
  if (!found || !label) return { before: '', after: '' }
  const digits = section.replace(/\[[^\]]*\]|"[^"]*"|\\./g, (s) => ' '.repeat(s.length))
  const digit = digits.search(/[0#?]/)
  const end = found.index + found[0].length
  const last = digits.search(/[0#?][^0#?]*$/)
  const gap = (s: string) => (/\s/.test(s.replace(/\*./g, '')) ? '\u00a0' : '')
  return found.index < digit
    ? { before: label + gap(found[0].slice(found[0].lastIndexOf(label) + label.length) + section.slice(end, digit)), after: '' }
    : { before: '', after: gap(section.slice(Math.min(last, found.index), found.index)) + label }
}
export function numberValue(value: string, format: string, epoch1904: boolean) {
  const n = Number(value)
  if (!format || format.length > 255) return value
  const section = format.split(';')[0]
  const plain = section.replace(/"[^"]*"|\\.|_./g, '')
  const elapsed = /\[(h+|m+|s+)\]/i.exec(plain)
  if (elapsed)
    return duration(n, elapsed[1][0].toLowerCase(), plain.slice(elapsed.index + elapsed[0].length))
  // Colors, conditions and locale tokens contain letters that are not dates.
  const shape = plain.replace(/\[[^\]]*\]/g, '')
  const time = /h|s/i.test(shape),
    date = /y|d/i.test(shape) || (!time && /m/i.test(shape))
  if (date || time) {
    const stamp =
      (epoch1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, n < 60 ? 31 : 30)) + Math.round(n * 86400000)
    if (!Number.isFinite(new Date(stamp).getTime())) return value
    const key = date ? (time ? 'both' : 'date') : 'time'
    if (!dates.has(key))
      dates.set(
        key,
        new Intl.DateTimeFormat(undefined, {
          timeZone: 'UTC',
          dateStyle: date ? 'medium' : undefined,
          timeStyle: time ? 'short' : undefined,
        }),
      )
    return dates.get(key)!.format(stamp)
  }
  if (!/[0#]/.test(shape)) return value
  const decimals = /\.([0#]+)/.exec(shape)?.[1] || ''
  const { before, after } = currency(section)
  const options: Intl.NumberFormatOptions = {
    style: shape.includes('%') ? 'percent' : 'decimal',
    maximumFractionDigits: Math.min(15, decimals.length),
    minimumFractionDigits: Math.min(15, decimals.replaceAll('#', '').length),
    useGrouping: shape.includes(','),
  }
  const key = JSON.stringify(options)
  if (!cached.has(key)) cached.set(key, new Intl.NumberFormat(undefined, options))
  return (before && n < 0 ? '-' : '') + before + cached.get(key)!.format(before ? Math.abs(n) : n) + after
}
function coordinate(cell: Element) {
  const ref = cell.getAttribute('r')
  if (ref === null) return
  const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/i.exec(ref)
  if (!match) throw Error(damaged)
  let column = 0
  for (const ch of match[1].toUpperCase()) column = column * 26 + ch.charCodeAt(0) - 64
  if (column > 16384) throw Error(damaged)
  return { column: column - 1, row: Number(match[2]) }
}
const all = (node: Document | Element | null | undefined, name: string) =>
  Array.from(node?.getElementsByTagNameNS('*', name) ?? [])
const child = (el: Element, name: string) => Array.from(el.children).find((n) => n.localName === name)
function content(el?: Element) {
  if (!el) return ''
  // Text runs and plain text only. Phonetic hints and formula markup aren't cell data.
  return Array.from(el.children, (n) =>
    n.localName === 't' ? n.textContent : n.localName === 'r' ? child(n, 't')?.textContent : '',
  ).join('')
}
const baseFormats: Record<number, string> = {
  1: '0',
  2: '0.00',
  3: '#,##0',
  4: '#,##0.00',
  5: '$#,##0',
  6: '$#,##0',
  7: '$#,##0.00',
  8: '$#,##0.00',
  9: '0%',
  10: '0.00%',
  14: 'm/d/yy',
  15: 'd-mmm-yy',
  16: 'd-mmm',
  17: 'mmm-yy',
  18: 'h:mm',
  19: 'h:mm:ss',
  20: 'h:mm',
  21: 'h:mm:ss',
  22: 'm/d/yy h:mm',
}
export async function readSheets(url: string) {
  if (url.length > 34 * 1024 * 1024) throw Error(large)
  const part = workbookParts(Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (s) => s.charCodeAt(0)))
  async function xml(name: string) {
    const source = await part(name)
    if (!source) return
    const doc = new DOMParser().parseFromString(source, 'application/xml')
    if (all(doc, 'parsererror').length) throw Error(damaged)
    return doc
  }
  const workbook = await xml('xl/workbook.xml')
  if (workbook?.documentElement.localName !== 'workbook') throw Error(damaged)
  const defs = all(child(workbook.documentElement, 'sheets'), 'sheet')
  if (defs.length > 100) throw Error(large)
  const epoch = all(workbook, 'workbookPr')[0]?.getAttribute('date1904')
  const links = new Map<string, string>()
  for (const el of all(await xml('xl/_rels/workbook.xml.rels'), 'Relationship')) {
    const id = el.getAttribute('Id')
    if (!id || links.has(id)) throw Error(damaged)
    const internal = (el.getAttribute('TargetMode') ?? 'Internal') === 'Internal'
    const type = el.getAttribute('Type')
    const target = el.getAttribute('Target') ?? ''
    const part = /^(?:\/?xl\/)?(worksheets\/[^/\\]+\.xml)$/.exec(target)
    links.set(id, internal && (!type || type.endsWith('/worksheet')) && part ? 'xl/' + part[1] : '')
  }
  const strings = all(await xml('xl/sharedStrings.xml'), 'si').map(content)
  const styles = await xml('xl/styles.xml')
  const formats = { ...baseFormats }
  for (const fmt of all(styles, 'numFmt'))
    formats[Number(fmt.getAttribute('numFmtId'))] = fmt.getAttribute('formatCode') || ''
  const style = all(all(styles, 'cellXfs')[0], 'xf').map(
    (e) => formats[Number(e.getAttribute('numFmtId'))] || '',
  )
  const sheets: Sheet[] = []
  // A small shared string table can expand many times when copied as text.
  let characters = 16_000_000
  for (const [i, sheet] of defs.entries()) {
    if ((sheet.getAttribute('state') ?? 'visible') !== 'visible') continue
    const ref =
      sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ??
      sheet.getAttributeNS('http://purl.oclc.org/ooxml/officeDocument/relationships', 'id') ??
      sheet.getAttribute('r:id')
    // Never guess sheetN.xml. An unrelated or hidden sheet can occupy that part.
    const path = ref && links.get(ref)
    if (!path) continue
    const page = await xml(path)
    if (page?.documentElement.localName !== 'worksheet') throw Error(damaged)
    const data = child(page.documentElement, 'sheetData')
    if (!data) throw Error(damaged)
    const cells: string[][] = []
    const numbers: number[][] = []
    let width = 0,
      lastRow = 0,
      wide = false
    for (const row of data.children) {
      if (row.localName !== 'row') continue
      const first = row.firstElementChild
      const r = Number(row.getAttribute('r') ?? (first && coordinate(first)?.row) ?? lastRow + 1)
      if (!Number.isInteger(r) || r <= lastRow || r > 1_048_576) throw Error(damaged)
      lastRow = r
      let last = -1
      for (const c of row.children) {
        if (c.localName !== 'c') continue
        const address = coordinate(c)
        const col = address?.column ?? last + 1
        if ((address && address.row !== r) || col <= last || col >= 16384) throw Error(damaged)
        last = col
        width = Math.max(width, Math.min(col + 1, 80))
        if (col >= 80) {
          wide = true
          continue
        }
        if (r > 1001) continue
        const type = c.getAttribute('t')
        const v = child(c, 'v')?.textContent ?? ''
        let value = v
        if (type === 'inlineStr') value = child(c, 'f') ? '' : content(child(c, 'is'))
        else if (type === 's') value = /^\d+$/.test(v) ? (strings[Number(v)] ?? '') : ''
        else if (type === 'b')
          value = v === '1' || v === 'true' ? 'TRUE' : v === '0' || v === 'false' ? 'FALSE' : ''
        else if ((!type || type === 'n') && v.trim() && Number.isFinite(Number(v))) {
          value = numberValue(v, style[Number(c.getAttribute('s'))], epoch === '1' || epoch === 'true')
          if (r > 1) (numbers[r - 2] ??= [])[col] = Number(v)
        }
        if ((characters -= value.length) < 0) throw Error(large)
        const line = (cells[r - 1] ??= [])
        line[col] = value
      }
    }
    // Fill gaps only inside the bounded preview. Never allocate to a sparse
    // sheet's last row number or trust its declared dimension.
    const count = width ? Math.min(lastRow, 1001, 1 + Math.floor(40000 / width)) : 0
    const [header = [], ...rows] = Array.from({ length: count }, (_, r) =>
      Array.from({ length: width }, (_, col) => cells[r]?.[col] ?? ''),
    )
    sheets.push({
      header,
      rows,
      numbers,
      total: Math.max(0, lastRow - 1),
      name: sheet.getAttribute('name') || 'Sheet ' + (i + 1),
      wide,
    })
  }
  if (!sheets.length) throw Error(damaged)
  return sheets
}
