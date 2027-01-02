async function workbook(summary,detail){
 const files=[],zip={file:(name,value)=>files.push([name,value])}
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships'
 const xml=v=>String(v).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
 const relations=links=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+links.map(([kind,path],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+kind+'" Target="'+path+'"/>').join('')+'</Relationships>'
 zip.file('_rels/.rels',relations([['officeDocument','xl/workbook.xml']]))
 zip.file('xl/_rels/workbook.xml.rels',relations([['worksheet','worksheets/sheet1.xml'],['worksheet','worksheets/sheet2.xml']]))
 zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+['workbook','worksheets/sheet1','worksheets/sheet2'].map((name,i)=>'<Override PartName="/xl/'+name+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+(i?'worksheet':'sheet.main')+'+xml"/>').join('')+'</Types>')
 zip.file('xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="Ведомость" sheetId="1" r:id="rId1"/><sheet name="Смены" sheetId="2" r:id="rId2"/></sheets></workbook>')
 ;[summary,detail].forEach((rows,i)=>{
 const body=rows.map((row,j)=>'<row r="'+(j+1)+'">'+row.map((v,k)=>'<c r="'+String.fromCharCode(65+k)+(j+1)+'" '+(typeof v==='number'?'t="n"><v>'+v+'</v>':'t="inlineStr"><is><t>'+xml(v)+'</t></is>')+'</c>').join('')+'</row>').join('')
 zip.file('xl/worksheets/sheet'+(i+1)+'.xml','<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="3" width="31" customWidth="1"/><col min="4" max="10" width="19" customWidth="1"/></cols><sheetData>'+body+'</sheetData></worksheet>')
 })
 return packFiles(files)
}
if(typeof module!=='undefined')module.exports=workbook
function packFiles(files){
 const bytes=new TextEncoder(),blocks=[],central=[]
 const u16=v=>new Uint8Array([v,v>>>8]),u32=v=>new Uint8Array([v,v>>>8,v>>>16,v>>>24])
 let offset=0,size=0
 for(const [path,text] of files){
  const n=bytes.encode(path),v=bytes.encode(text)
  let crc=-1
  for(const byte of v){
   crc^=byte
   for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
  }
  const header=[u16(20),u16(0),u16(0),u16(0),u16(33),u32(~crc),u32(v.length),u32(v.length),u16(n.length),u16(0)]
  blocks.push(u32(0x04034b50),...header,n,v)
  central.push(u32(0x02014b50),u16(20),...header,u16(0),u16(0),u16(0),u32(0),u32(offset),n)
  offset+=30+n.length+v.length;size+=46+n.length
 }
 const result=new Uint8Array(offset+size+22)
 let pos=0
 for(const b of [...blocks,...central,u32(0x06054b50),u32(0),u16(files.length),u16(files.length),u32(size),u32(offset),u16(0)]){
  result.set(b,pos);pos+=b.length
 }
 return result
}
