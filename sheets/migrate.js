const fs=require('node:fs'),assert=require('node:assert/strict')
const {read,save,api}=require('./store')
async function migrate(){
 const src=JSON.parse(fs.readFileSync(process.argv[2],'utf8'))
 const {profiles,attendance_events,pfc_schedule_entries=[]}=src
 assert(profiles.length&&Array.isArray(attendance_events))
 const ids=new Set(),names=new Set()
 const staff=profiles.map(p=>{
 const username=p.username?.trim().toLowerCase()
 assert(username&&!names.has(username)&&p.id&&!ids.has(p.id)&&['employee','manager'].includes(p.role)&&typeof p.is_active==='boolean')
 ids.add(p.id);names.add(username)
 const hourly_rate=Number(p.hourly_rate??0)
 assert(Number.isFinite(hourly_rate)&&hourly_rate>=0)
 return {...p,username,hourly_rate}
 })
 const events=attendance_events.map(e=>{
 assert(e.id&&ids.has(e.user_id)&&['check_in','check_out'].includes(e.event_type)&&Number.isFinite(Date.parse(e.occurred_at)))
 return {...e,occurred_at:new Date(e.occurred_at).toISOString(),rate:e.rate??staff.find(p=>p.id===e.user_id).hourly_rate}
 })
 assert(new Set(events.map(e=>e.id)).size===events.length)
 assert(pfc_schedule_entries.every(x=>ids.has(x.employee_id)&&x.work_date))
 const archive=[['table','row','json']]
 for(const [table,rows] of Object.entries(src)){
 assert(/^[a-z_]+$/.test(table)&&Array.isArray(rows))
 rows.forEach((v,i)=>{const str=JSON.stringify(v);assert(str.length<48000);archive.push([table,i+1,str])})
 }
 console.log('Profiles / events / schedule / archive',staff.length,events.length,pfc_schedule_entries.length,archive.length-1)
 if(process.argv[3]!=='--apply')return
 const before=await read()
 assert(Object.values(before).every(a=>!a.length))
 await api(':batchUpdate',{requests:[{addSheet:{properties:{title:'source_archive',gridProperties:{rowCount:archive.length,columnCount:3}}}}]})
 for(let i=0;i<archive.length;i+=250)await api('/values:batchUpdate',{valueInputOption:'RAW',data:[{range:'source_archive!A'+(i+1),values:archive.slice(i,i+250)}]})
 for(const [k,rows] of Object.entries({profiles:staff,attendance_events:events,pfc_schedule_entries})){
 for(let i=0;i<rows.length;i+=500)await save([[k,i,rows.slice(i,i+500)]])
 const after=await read()
 assert.deepEqual(after[k].map(r=>r.id),rows.map(r=>r.id))
 }
 console.log('IDs verified')
}
migrate().catch(()=>{console.error('Import stopped. Inspect source and destination before retrying.');process.exitCode=1})
