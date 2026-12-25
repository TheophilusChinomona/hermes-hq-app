import JSZip from 'jszip'

const xml = (text: string) => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + text
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const kind = 'application/vnd.openxmlformats-officedocument.'
const zip = async (parts: Record<string, string>) => {
  const file = new JSZip()
  for (const [name, text] of Object.entries(parts)) file.file(name, xml(text))
  return file.generateAsync({ type: 'nodebuffer' })
}
const links = (...to: [string, string][]) =>
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  to.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`).join('') +
  '</Relationships>'
const types = (...of: [string, string][]) =>
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  of.map(([part, type]) => `<Override PartName="${part}" ContentType="${kind}${type}+xml"/>`).join('') +
  '</Types>'

export const wordFile = (text: string) => zip({
  '[Content_Types].xml': types(['/word/document.xml', 'wordprocessingml.document.main']),
  '_rels/.rels': links(['officeDocument', 'word/document.xml']),
  'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`,
})
const tree = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>'
const names = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${rel}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`
const map = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'
const fill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
export const slideFile = (text: string) => zip({
  '[Content_Types].xml': types(['/ppt/presentation.xml', 'presentationml.presentation.main'], ['/ppt/slides/slide1.xml', 'presentationml.slide'],
    ['/ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout'], ['/ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster'], ['/ppt/theme/theme1.xml', 'theme']),
  '_rels/.rels': links(['officeDocument', 'ppt/presentation.xml']),
  'ppt/_rels/presentation.xml.rels': links(['slideMaster', 'slideMasters/slideMaster1.xml'], ['slide', 'slides/slide1.xml']),
  'ppt/presentation.xml': `<p:presentation ${names}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  'ppt/slides/_rels/slide1.xml.rels': links(['slideLayout', '../slideLayouts/slideLayout1.xml']),
  'ppt/slides/slide1.xml': `<p:sld ${names}><p:cSld><p:spTree>${tree}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="6858000" cy="1371600"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="4400"/><a:t>${text}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`,
  'ppt/slideLayouts/_rels/slideLayout1.xml.rels': links(['slideMaster', '../slideMasters/slideMaster1.xml']),
  'ppt/slideLayouts/slideLayout1.xml': `<p:sldLayout ${names}><p:cSld><p:spTree>${tree}</p:spTree></p:cSld></p:sldLayout>`,
  'ppt/slideMasters/_rels/slideMaster1.xml.rels': links(['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']),
  'ppt/slideMasters/slideMaster1.xml': `<p:sldMaster ${names}><p:cSld><p:spTree>${tree}</p:spTree></p:cSld><p:clrMap ${map}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  'ppt/theme/theme1.xml': `<a:theme ${names} name="Plain"><a:themeElements><a:clrScheme name="Plain">${['dk1', 'lt1', 'dk2', 'lt2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((name) => `<a:${name}><a:srgbClr val="${name.startsWith('lt') ? 'FFFFFF' : '222222'}"/></a:${name}>`).join('')}</a:clrScheme><a:fontScheme name="Plain"><a:majorFont><a:latin typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="Plain"><a:fillStyleLst>${fill}</a:fillStyleLst><a:lnStyleLst><a:ln>${fill}</a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
})
