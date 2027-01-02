const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto')
const report=require('./payroll'),store=require('./store')
const {PORT=8080,ORIGIN,LAT,LON,RADIUS=100,AUTH_FILE}=process.env
const demo=process.env.DEMO==='1'
if(!demo&&(!AUTH_FILE||!ORIGIN?.startsWith('https://')||!process.env.SHEET_ID))throw Error('Missing configuration')
const uuid=crypto.randomUUID,sessions=new Map(),failures=new Map()
const now=Date.now()
let db=demo?{profiles:['manager','employee','worker'].map((username,i)=>({id:username,username,full_name:['Руководитель','Анна Орлова','Иван Белов'][i],role:i?'employee':'manager',is_active:true,hourly_rate:450})),attendance_events:[-7,-3,-1].map((h,i)=>({id:uuid(),user_id:i===2?'worker':'employee',occurred_at:new Date(now+h*3600000).toISOString(),event_type:i===1?'check_out':'check_in'})),pfc_schedule_entries:[],audit:[]}:null
let readAt=0,queue=Promise.resolve()
function check(condition,message){if(!condition)throw Object.assign(Error(message),{public:true})}
function password(login,value){
 if(demo)return value==='demo'
 const records=JSON.parse(fs.readFileSync(AUTH_FILE,'utf8'))
 const r=records.find(x=>x.username===login)
 return !!r&&crypto.timingSafeEqual(crypto.scryptSync(value,r.salt,64),Buffer.from(r.hash,'hex'))
}
async function request(req,res,b){
 const {action,month,period='month'}=b
 check(['first','second','month'].includes(period),'Неверный период')
 check(/^20\d\d-(0[1-9]|1[012])$/.test(month),'Неверный месяц')
 const key=req.headers.cookie?.match(/(?:^|; *)pfc=([\da-f-]+)/)?.[1]
 let session=sessions.get(key)
 if(action==='logout'){sessions.delete(key);return {}}
 if(action==='login'){
 const login=String(b.username).trim().toLowerCase()
 const hits=(failures.get(login)||[]).filter(t=>t>Date.now()-60000)
 check(hits.length<6,'Повторите через минуту')
 failures.set(login,[...hits,Date.now()])
 check(password(login,String(b.password)),'Проверьте логин и пароль')
 failures.delete(login)
 const token=uuid()
 session={login,until:Date.now()+86400000*14}
 sessions.set(token,session)
 res.setHeader('Set-Cookie','pfc='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=1209600'+(demo?'':'; Secure'))
 }
 if(!session||session.until<Date.now())return {login:true}
 if(!demo&&(action!=='view'||Date.now()-readAt>10000)){
 db=await store.read();readAt=Date.now()
 }
 const {profiles,attendance_events:events,pfc_schedule_entries:plan}=db
 const me=profiles.find(p=>p.username===session.login&&p.is_active===true)
 if(!me)return {login:true}
 const manager=me.role==='manager'
 const people=profiles.filter(p=>p.role==='employee'&&(manager||p.id===me.id))
 const changes=[]
 function write(k,o,i=db[k].length){changes.push([k,i,[o]])}
 let message=''
 if(action==='check-in'||action==='check-out'){
 check(me.role==='employee','Отметки доступны сотрудникам')
 if(!demo){
 const {lat,lon,accuracy}=b
 check([lat,lon,accuracy].every(Number.isFinite)&&accuracy>0&&accuracy<=100,'Недостаточная точность GPS')
 const rad=Math.PI/180
 const h=Math.sin((lat-LAT)*rad/2)**2+Math.cos(lat*rad)*Math.cos(LAT*rad)*Math.sin((lon-LON)*rad/2)**2
 check(LAT&&LON&&12742000*Math.asin(Math.sqrt(h))<=Number(RADIUS),'Вне зоны ПФЦ или зона не настроена')
 }
 const entry=action==='check-in'
 const current=report(people,events,month)[0]
 check(!!current.open!==entry,entry?'Смена уже открыта':'Нет открытой смены')
 write('attendance_events',{id:uuid(),user_id:me.id,event_type:entry?'check_in':'check_out',occurred_at:new Date().toISOString(),source:'nfc',rate:me.hourly_rate})
 message=entry?'Приход записан':'Уход записан'
 }else if(['rate','manual','plan'].includes(action)){
 const p=people.find(p=>p.id===b.id)
 check(manager&&p&&b.reason?.trim(),'Укажите сотрудника и причину')
 let before=null
 if(action==='rate'){
 check(Number.isFinite(b.rate)&&b.rate>=0,'Проверьте ставку')
 before=p;write('profiles',{...p,hourly_rate:b.rate},profiles.indexOf(p))
 }else{
 const start=Date.parse(b.start+'+03:00'),end=Date.parse(b.end+'+03:00')
 check(start<end&&end-start<=86400000,'Проверьте интервал до 24 часов')
 if(action==='manual'){
 check(end<=Date.now(),'Смена ещё не закончена')
 const all=report([p],events,b.start.slice(0,7))[0]
 check(!all.warnings.length&&!events.some(e=>e.user_id===p.id&&Date.parse(e.occurred_at)>=start&&Date.parse(e.occurred_at)<=end)&&
 !report([p],events.filter(e=>Date.parse(e.occurred_at)<start),month)[0].open,'Пересечение смен или ошибка в истории')
 ;[start,end].forEach((t,i)=>write('attendance_events',{id:uuid(),user_id:p.id,event_type:i?'check_out':'check_in',occurred_at:new Date(t).toISOString(),source:'manual',rate:p.hourly_rate},events.length+i))
 }else{
 const day=b.start.slice(0,10)
 before=plan.find(x=>x.employee_id===p.id&&x.work_date===day)
 write('pfc_schedule_entries',{id:before?.id||uuid(),employee_id:p.id,work_date:day,status:'work',planned_start:b.start.slice(11),planned_end:b.end.slice(11),planned_hours:(end-start)/3600000,note:b.reason},before?plan.indexOf(before):plan.length)
 }
 }
 write('audit',{id:uuid(),manager_id:me.id,time:new Date().toISOString(),reason:b.reason,before:JSON.stringify(before),after:JSON.stringify(changes.map(c=>c[2][0]))})
 message='Сохранено'
 }
 if(changes.length){
 if(!demo){readAt=0;await store.save(changes)}
 for(const [k,i,[obj]] of changes)db[k][i]=obj
 }
 return {manager,name:me.full_name,message,demo,rows:report(profiles.filter(p=>people.some(x=>x.id===p.id)),events,month,Date.now(),period),month,period,plan:plan.filter(x=>people.some(p=>p.id===x.employee_id)&&x.work_date.startsWith(month))}
}
http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; frame-ancestors 'none'")
 if(req.method==='GET'){
 const path=req.url.split('?')[0]
 const type={'/':'text/html','/ui.js':'application/javascript','/ui.css':'text/css'}[path]
 if(typeof type!=='string'){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',type+'; charset=utf-8')
 return res.end(fs.readFileSync(__dirname+(path==='/'?'/index.html':path)))
 }
 res.setHeader('Content-Type','application/json')
 try{
 check(req.method==='POST'&&req.url==='/api'&&req.headers['content-type']==='application/json'&&(demo||req.headers.origin===ORIGIN),'Запрос отклонён')
 let raw=''
 for await(const part of req.setEncoding('utf8')){raw+=part;check(raw.length<8192,'Слишком большой запрос')}
 const body=JSON.parse(raw)
 const next=queue.then(()=>request(req,res,body))
 queue=next.catch(()=>{})
 res.end(JSON.stringify(await next))
 }catch(e){res.end(JSON.stringify({error:e.public?e.message:'Ошибка сервера. Обновите данные перед повтором.'}))}
}).listen(Number(PORT),'127.0.0.1')
