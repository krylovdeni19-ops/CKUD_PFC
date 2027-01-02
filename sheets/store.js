const schema={
 profiles:'id full_name username role is_active hourly_rate',
 attendance_events:'id user_id event_type occurred_at source rate',
 pfc_schedule_entries:'id employee_id work_date status planned_start planned_end planned_hours note',
 audit:'id manager_id time reason before after'
}
const keys=Object.keys(schema)
const columns=k=>schema[k].split(' ')
const row=(k,o)=>columns(k).map(c=>o[c]??'')
let auth
async function api(path,body){
 auth??=new (require('google-auth-library').GoogleAuth)({scopes:['https://www.googleapis.com/auth/spreadsheets']})
 const r=await auth.request({url:'https://sheets.googleapis.com/v4/spreadsheets/'+process.env.SHEET_ID+path,method:body?'POST':'GET',data:body,timeout:15000,retry:false})
 return r.data
}
async function init(){
 const meta=await api('?fields=sheets.properties')
 if(meta.sheets.some(s=>keys.includes(s.properties.title)))throw Error('Уже настроено')
 await api(':batchUpdate',{requests:keys.map(title=>({addSheet:{properties:{title,gridProperties:{frozenRowCount:1}}}}))})
 await api('/values:batchUpdate',{valueInputOption:'RAW',data:keys.map(k=>({range:k+'!A1',values:[columns(k)]}))})
}
async function read(){
 const {valueRanges}=await api('/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&'+keys.map(k=>'ranges='+k+'!A:Z').join('&'))
 return Object.fromEntries(keys.map((k,i)=>{
 const [head,...rows]=valueRanges[i].values
 if(head.join(' ')!==schema[k])throw Error('Структура '+k)
 return [k,rows.map(r=>Object.fromEntries(columns(k).map((c,j)=>[c,r[j]===''?null:r[j]??null])))]
 }))
}
async function save(changes){
 await api('/values:batchUpdate',{valueInputOption:'RAW',data:changes.map(([k,index,objects])=>({range:k+'!A'+(index+2),values:objects.map(o=>row(k,o))}))})
}
module.exports={read,save,init,api,keys}
if(require.main===module)init().catch(()=>{console.error('Не удалось создать листы. Проверьте права и названия.');process.exitCode=1})
