const http=require('node:http'),fs=require('node:fs'),crypto=require('node:crypto')
const runOffice=require('./engine'),store=require('./store')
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
 if(!demo&&['check-in','check-out'].includes(action)){
 const {lat,lon,accuracy}=b
 check(Math.abs(lat)<=90&&Math.abs(lon)<=180&&[lat,lon,accuracy].every(Number.isFinite)&&accuracy>0&&accuracy<=100,'Недостаточная точность GPS')
 const rad=Math.PI/180
 const h=Math.sin((lat-LAT)*rad/2)**2+Math.cos(lat*rad)*Math.cos(LAT*rad)*Math.sin((lon-LON)*rad/2)**2
 check(LAT&&LON&&12742000*Math.asin(Math.sqrt(h))<=Number(RADIUS),'Вне зоны ПФЦ или зона не настроена')
 }
 const out=runOffice(structuredClone(db),me,b)
 if(out.changes.length){
  readAt=0
  if(!demo)await store.save(out.changes)
  for(const [k,i,[obj]] of out.changes)db[k][i]=obj
 }
 return {...out.result,demo}
}
http.createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 res.setHeader('X-Frame-Options','DENY')
 res.setHeader('Content-Security-Policy',"default-src 'self'; base-uri 'none'; frame-ancestors 'none'")
 if(req.method==='GET'){
 const path=req.url.split('?')[0]
 const type={'/':'text/html','/ui.js':'application/javascript','/ui.css':'text/css','/excel.js':'application/javascript','/icons.js':'application/javascript','/app.webmanifest':'application/manifest+json','/logo.svg':'image/svg+xml','/worker.js':'application/javascript','/payroll.js':'application/javascript','/engine.js':'application/javascript'}[path]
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
