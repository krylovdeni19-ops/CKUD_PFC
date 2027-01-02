const schema={
 profiles:'id full_name username role is_active hourly_rate',
 attendance_events:'id user_id event_type occurred_at source rate',
 pfc_schedule_entries:'id employee_id work_date status planned_start planned_end planned_hours note',
 audit:'id manager_id time reason before after'
}
const keys=Object.keys(schema)
const columns=k=>schema[k].split(' ')
const row=(k,o)=>columns(k).map(c=>o[c]??'')
function report(people,events,month,now=Date.now(),period='month'){
  const [y,m]=month.split('-').map(Number)
  const from=Date.UTC(y,m-1,period==='first'?14:period==='second'?28:1,-3)
  const to=period==='first'?Date.UTC(y,m-1,28,-3):Date.UTC(y,m,period==='second'?14:1,-3)
  return people.map(p=>{
    const shifts=[],warnings=[]
    let open=null,ms=0,pay=0
    for(const e of events.filter(e=>e.user_id===p.id).sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at))){
      const t=Date.parse(e.occurred_at)
      if(!Number.isFinite(t)||t>now){warnings.push('Проверьте время '+e.id);continue}
      if(e.event_type==='check_in'){
        if(open)warnings.push('Повторный вход '+e.occurred_at)
        else open=e
      }else if(e.event_type==='check_out'&&open){
        const start=Date.parse(open.occurred_at),duration=Math.min(t,to)-Math.max(start,from)
        if(duration>0){
          const rate=Number(open.rate??p.hourly_rate)
          if(!Number.isFinite(rate)||rate<0)throw Error('Проверьте ставку')
          const amount=duration/3600000*rate
          ms+=duration;pay+=amount
          shifts.push({start,end:t,duration,rate,amount,id:open.id,out:e.id})
        }
        open=null
      }else warnings.push('Нет парной отметки '+e.occurred_at)
    }
    return {id:p.id,name:p.full_name,active:p.is_active,rate:p.hourly_rate,open:open?.occurred_at,ms,pay:Math.round(pay*100)/100,shifts,warnings}
  })
}
const calculate=typeof module==='undefined'?report:require('./payroll')
function windowFor(month,period){
 const [y,m]=month.split('-').map(Number)
 return [Date.UTC(y,m-1,period==='first'?14:period==='second'?28:1,-3),
 period==='first'?Date.UTC(y,m-1,28,-3):Date.UTC(y,m,period==='second'?14:1,-3)]
}
function runOffice(db,me,b,now=Date.now()){
 const {action,month,period='month'}=b
 const {profiles,attendance_events:events,pfc_schedule_entries:plan,audit}=db
 const manager=me.role==='manager',people=profiles.filter(x=>x.role==='employee'&&(manager||x.id===me.id))
 const changes=[],uuid=()=>Utilities.getUuid()
 const check=(v,m)=>{if(!v)throw Object.assign(Error(m),{public:true})}
 const write=(key,obj,i=db[key].length)=>changes.push([key,i,[obj]])
 const time=new Date(now).toISOString(),key=month+'/'+period
 const ledger=audit.map(x=>JSON.parse(x.after||'null')).filter(x=>x?.entry)
 const bounds=windowFor(month,period)
 const frozen=ledger.filter(x=>x.entry==='lock')
 const totals=()=>calculate(people,events,month,now,period).map(r=>{
  let bonus=0,paid=0
  for(const x of ledger.filter(x=>x.id===r.id&&x.key===key)){
   if(x.entry==='bonus')bonus+=x.amount
   if(x.entry==='payment')paid+=x.amount
   if(x.entry==='reverse')paid-=x.amount
  }
  paid=Math.round(paid*100)/100;bonus=Math.round(bonus*100)/100
  const lock=frozen.find(x=>x.id===r.id&&x.key===key)
  const pay=lock?.pay??r.pay
  return {...r,pay,ms:lock?.ms??r.ms,locked:!!lock,bonus,paid,due:Math.round((pay+bonus-paid)*100)/100}
 })
 let message=''
 const p=people.find(x=>x.id===b.id)
 if(['check-in','check-out'].includes(action)){
  check(me.role==='employee','Отметки доступны сотрудникам')
  const entry=action==='check-in',r=totals()[0]
  check(!!r.open!==entry,entry?'Смена уже открыта':'Нет открытой смены')
  if(entry)check(me.hourly_rate>0,'Обратитесь к руководителю для настройки ставки')
  write('attendance_events',{id:uuid(),user_id:me.id,event_type:entry?'check_in':'check_out',occurred_at:time,source:'nfc',rate:me.hourly_rate})
  message=entry?'Приход записан':'Уход записан'
 }else if(action==='create'){
  check(manager,'Доступ только руководителю')
  const username=String(b.username||'').trim().toLowerCase(),full_name=String(b.full_name||'').trim()
  check(/^[a-z0-9._-]{3,48}$/.test(username)&&!profiles.some(x=>x.username===username),'Нужен уникальный логин латиницей от 3 символов')
  check(full_name.length>1&&full_name.length<=100&&!profiles.some(x=>String(x.full_name).toLowerCase()===full_name.toLowerCase()),'Укажите уникальные ФИО, при необходимости добавьте номер')
  check(Number.isFinite(b.rate)&&b.rate>0&&b.rate<=1e6,'Проверьте ставку')
  const id=uuid()
  write('profiles',{id,full_name,username,hourly_rate:b.rate,is_active:true,role:'employee'})
  write('audit',{id:uuid(),time,manager_id:me.id,reason:'Создание сотрудника',after:JSON.stringify({entry:'create',id})})
  message='Сотрудник добавлен'
 }else if(!['login','view'].includes(action)){
  check(manager&&p&&typeof b.reason==='string'&&b.reason.trim(),'Нужны права руководителя, сотрудник и причина')
  const r=totals().find(x=>x.id===p.id)
  let before=null,after
  if(action==='reverse'){
   const src=ledger.find(x=>x.entry==='payment'&&x.id===p.id&&x.requestId===b.target)
   check(src&&src.requestId&&!ledger.some(x=>x.entry==='reverse'&&x.target===src.requestId),'Выплата не найдена или уже отменена')
   after={entry:'reverse',key:src.key,id:p.id,amount:src.amount,target:src.requestId,requestId:uuid()}
  }else if(['payment','bonus','lock'].includes(action)){
   check(period!=='month','Выберите расчётный период')
   check(typeof b.requestId==='string'&&b.requestId.length>=16&&!ledger.some(x=>x.requestId===b.requestId),'Запрос уже обработан')
   const amount=b.amount
   if(action==='lock'){
    check(!r.locked&&now>=bounds[1]&&!r.warnings.length&&(!r.open||Date.parse(r.open)>=bounds[1]),'Период ещё идёт, закрыт или есть незавершённые смены')
   }else{
    check(Number.isFinite(amount)&&amount>0&&amount<=1e7&&Math.abs(amount*100-Math.round(amount*100))<1e-6,'Проверьте сумму')
    check(action==='payment'?amount<=r.due:!r.locked,'Превышен остаток или период закрыт')
   }
   after={entry:action,key,id:p.id,amount:action==='lock'?0:amount,requestId:b.requestId,pay:r.pay,ms:r.ms}
  }else if(action==='rate'){
   check(Number.isFinite(b.rate)&&b.rate>0&&b.rate<=1e6,'Проверьте ставку')
   before=p;write('profiles',{...p,hourly_rate:b.rate},profiles.indexOf(p))
  }else if(['manual','plan','correct'].includes(action)){
   const start=Date.parse(b.start+'+03:00'),end=Date.parse(b.end+'+03:00')
   check(start<end&&end-start<=86400000,'Проверьте интервал до 24 часов')
   if(action==='plan'){
    const day=b.start.slice(0,10)
    before=plan.find(x=>x.employee_id===p.id&&x.work_date===day)
    write('pfc_schedule_entries',{id:before?.id||uuid(),employee_id:p.id,work_date:day,status:'work',planned_start:b.start.slice(11),planned_end:b.end.slice(11),planned_hours:(end-start)/3600000,note:b.reason},before?plan.indexOf(before):plan.length)
   }else{
    check(end<=now,'Смена ещё не закончена')
    const old=action==='correct'?r.shifts.find(s=>String(s.id)===b.shift):null
    check(action==='manual'||old,'Не найдена смена')
    const pair=old?[old.id,old.out].map(id=>events.find(e=>e.id===id)):null
    before=pair
    for(const f of frozen.filter(x=>x.id===p.id)){
     const [a,z]=windowFor(...f.key.split('/'))
     check(!(start<z&&end>a)&&!(old&&old.start<z&&old.end>a),'Период закрыт')
    }
    const others=events.filter(e=>e.user_id===p.id&&!pair?.includes(e))
    check(!r.warnings.length&&!others.some(e=>Date.parse(e.occurred_at)>=start&&Date.parse(e.occurred_at)<=end)&&
     !calculate([p],others.filter(e=>Date.parse(e.occurred_at)<start),month,now)[0].open,'Пересечение смен или ошибка в истории')
    check((old?.rate??p.hourly_rate)>0,'Проверьте ставку')
    ;[start,end].forEach((t,i)=>write('attendance_events',{id:pair?.[i].id??uuid(),user_id:p.id,event_type:i?'check_out':'check_in',occurred_at:new Date(t).toISOString(),source:'manual',rate:old?.rate??p.hourly_rate},pair?events.indexOf(pair[i]):events.length+i))
   }
  }else check(false,'Неизвестная операция')
  write('audit',{id:uuid(),manager_id:me.id,time,reason:b.reason,before:JSON.stringify(before),after:JSON.stringify(after||{entry:action,id:p.id,records:changes.map(c=>c[2][0])})})
  message='Сохранено'
 }
 for(const [k,i,[obj]] of changes)db[k][i]=obj
 if(changes.length)return {changes,result:{...runOffice(db,me,{action:'view',month,period},now).result,message}}
 const midnight=Math.floor((now+10800000)/86400000)*86400000-10800000
 const timeline=people.map(p=>{
  const logs=events.filter(e=>e.user_id===p.id).sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at))
  let open=null
  const days=Array(7).fill(0)
  for(const e of logs){
   const t=Date.parse(e.occurred_at)
   if(t>now)continue
   if(e.event_type==='check_in')open??=t
   else if(open!==null&&e.event_type==='check_out'){
    days.forEach((v,i)=>{const a=midnight+(i-6)*86400000;days[i]+=Math.max(0,Math.min(t,a+86400000)-Math.max(open,a))})
    open=null
   }
  }
  return days
 })
 const today=new Date(now+10800000).toISOString().slice(0,10)
 const allowed=new Set(people.map(x=>x.id))
 const history=audit.slice().reverse().flatMap(a=>{
  const x=JSON.parse(a.after||'null')
  if(!x||!allowed.has(x.id)||!manager&&!['bonus','payment','lock','reverse'].includes(x.entry))return []
  return [{id:x.id,target:x.requestId,reversed:x.entry==='payment'&&ledger.some(y=>y.entry==='reverse'&&y.target===x.requestId),time:a.time,reason:manager?a.reason:'',amount:x.amount,entry:x.entry,key:x.key}]
 })
 return {changes,result:{manager,week:Array.from({length:7},(_,i)=>timeline.reduce((s,d)=>s+d[i],0)),name:me.full_name,rows:totals(),month,period,history,
 plan:plan.filter(x=>allowed.has(x.employee_id)&&(x.work_date.startsWith(month)||x.work_date===today||Date.parse(x.work_date+'T00:00+03:00')>=bounds[0]&&Date.parse(x.work_date+'T00:00+03:00')<bounds[1]))}}
}
function setupPfc(){
 const book=SpreadsheetApp.getActiveSpreadsheet()
 const props=PropertiesService.getScriptProperties()
 if(!book||props.getProperty('SHEET_ID'))throw Error('Проверьте привязку и настройки проекта')
 for(const k of keys){
  if(book.getSheetByName(k).getRange(1,1,1,columns(k).length).getValues()[0].join(' ')!==schema[k])throw Error(k)
 }
 if(book.getSheetByName('profiles').getLastRow()===1)book.getSheetByName('profiles').appendRow([Utilities.getUuid(),'Руководитель','manager','manager',true,0])
 props.setProperty('SHEET_ID',book.getId())
}
function onOpen(){
 SpreadsheetApp.getUi().createMenu('ПФЦ').addItem('Создать или сменить код входа','issuePfcCode').addToUi()
}
function hashCode_(s){
 return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,s,Utilities.Charset.UTF_8))
}
function issuePfcCode(){
 const ui=SpreadsheetApp.getUi(),result=ui.prompt('Логин из profiles. Новый код отменит предыдущий.',ui.ButtonSet.OK_CANCEL)
 if(result.getSelectedButton()!==ui.Button.OK)return
 const name=result.getResponseText().trim().toLowerCase()
 if(!name||!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('profiles').getDataRange().getValues().slice(1).some(r=>r[2]===name&&r[4]===true))throw Error('Нет активного профиля')
 const code=Utilities.getUuid()+Utilities.getUuid()
 PropertiesService.getScriptProperties().setProperty('login:'+name,hashCode_(code))
 ui.alert('Сохраните код в менеджере паролей. Повторно его посмотреть нельзя.\n'+code)
}
function doPost(e){
 const reply=x=>ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON)
 const lock=LockService.getScriptLock()
 try{
  if(e.postData.contents.length>12000)return reply({error:'Слишком большой запрос'})
  const b=JSON.parse(e.postData.contents),p=PropertiesService.getScriptProperties()
  const name=String(b.authUser||'').trim().toLowerCase()
  if(!b.authCode||hashCode_(String(b.authCode))!==p.getProperty('login:'+name))return reply({error:'Проверьте логин и код'})
  if(!/^20\d\d-(0[1-9]|1[012])$/.test(b.month)||!['first','second','month'].includes(b.period))return reply({error:'Проверьте период'})
  if(!lock.tryLock(10000))return reply({error:'Повторите через минуту'})
  const id=p.getProperty('SHEET_ID')
  const ranges=Sheets.Spreadsheets.Values.batchGet(id,{ranges:keys.map(k=>k+'!A:Z'),valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges
  const db={}
  keys.forEach((k,i)=>{
   const [header,...rows]=ranges[i].values
   if(header.join(' ')!==schema[k])throw Error(k)
   db[k]=rows.map(r=>Object.fromEntries(columns(k).map((field,j)=>[field,r[j]??null])))
  })
  const me=db.profiles.find(r=>r.username===name&&r.is_active===true)
  if(!me)return reply({error:'Профиль недоступен'})
  if(['check-in','check-out'].includes(b.action)){
   const a=p.getProperty('LAT'),o=p.getProperty('LON'),radius=Number(p.getProperty('RADIUS')||100)
   const {lat,lon,accuracy}=b,rad=Math.PI/180
   const h=Math.sin((lat-a)*rad/2)**2+Math.cos(lat*rad)*Math.cos(a*rad)*Math.sin((lon-o)*rad/2)**2
   if(!(a&&o&&[lat,lon,accuracy,radius].every(Number.isFinite)&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&accuracy>0&&accuracy<=100&&12742000*Math.asin(Math.sqrt(h))<=radius))return reply({error:'Проверьте геозону и точность GPS'})
  }
  const {changes,result}=runOffice(db,me,b)
  if(changes.length)Sheets.Spreadsheets.Values.batchUpdate({valueInputOption:'RAW',data:changes.map(([k,i,items])=>({range:k+'!A'+(i+2),values:items.map(x=>row(k,x))}))},id)
  return reply(result)
 }catch(err){return reply({error:err.public?err.message:'Ошибка подключения. Сверьте историю перед повтором.'})}
 finally{if(lock.hasLock())lock.releaseLock()}
}
