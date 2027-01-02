const $=s=>document.getElementById(s),esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=k=>'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[k]+'</svg>'
const btn=(a,t,k='',cls='',id='')=>'<button class="'+cls+'" data-act="'+a+'" data-id="'+esc(id)+'">'+(k?icon(k):'')+t+'</button>'
const bare=(a,k,title)=>'<button data-act="'+a+'" title="'+title+'" aria-label="'+title+'">'+icon(k)+'</button>'
const money=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽',day=86400000
const stamp=t=>new Date(+new Date(t)+10800000).toISOString(),date=t=>stamp(t).slice(0,10),hm=t=>stamp(t).slice(11,16)
const local=(t,options)=>new Date(t).toLocaleDateString('ru-RU',{timeZone:'Europe/Moscow',...options})
const short=t=>local(t,{day:'2-digit',month:'short'}),duration=t=>Math.floor(t/3600000)+' ч '+String(Math.floor(t/60000)%60).padStart(2,'0')+' мин'
const names={create:'Добавить сотрудника',reverse:'Отмена выплаты',home:'Обзор',team:'Сотрудники',plan:'График',time:'Табель',pay:'Зарплата',history:'История',settings:'Настройки',rate:'Изменить ставку',manual:'Добавить смену',correct:'Исправить смену',bonus:'Премия',payment:'Учесть выплату',lock:'Закрыть период'}
const labels={...names,rate:'Изменение ставки',manual:'Ручная смена',correct:'Исправление смены',payment:'Выплата',plan:'План смены',lock:'Закрытие периода'}
const navIcons={home:'LayoutDashboard',team:'Users',plan:'CalendarDays',time:'Clock3',pay:'Wallet',history:'History',settings:'Settings'}
const demo=!!window.sandbox,modal=$('modal'),today=()=>date(Date.now())
let chosenDay='',tab='home',month=today().slice(0,7),period='month',state,busy=false,filter='all',query='',noticeTimer,link=new URLSearchParams(location.search).get('action')
document.body.classList.toggle('dark',localStorage.theme==='dark')
const logo='<div class="brand"><img width="39" src="logo.svg" alt="">ПФЦ <small>СКУД</small></div>'
function toast(s){$('toast').hidden=false;$('toast').textContent=s;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('toast').hidden=true,5500)}
async function call(action='view',params={}){
 if(busy)return
 busy=true
 try{
  const req={action,month,period,...params}
  const out=demo?await sandbox(req):await (await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req)})).json()
  if(out.error)throw Error(out.error)
  if(action==='logout'){location.replace('/');return}
  if(out.login){state=null;modal.close();document.body.classList.add('auth');$('rail').innerHTML=$('bottom').innerHTML=$('head').innerHTML=''
   $('view').innerHTML='<form id="login" class="card">'+logo+'<h1>Вход в кабинет</h1><label>Логин<input name="username" autocomplete="username" required></label><label>Пароль<input type="password" name="password" autocomplete="current-password" required></label><button class="primary">Войти</button></form>';return}
  if(action!=='view')modal.close()
  state=out;document.body.classList.remove('auth');render()
  if(out.message)toast(out.message)
  if(!out.manager&&['check-in','check-out'].includes(link)){
   const op=link;link=null;history.replaceState({},'','./')
   const pos=demo?{}:await new Promise((ok,fail)=>navigator.geolocation.getCurrentPosition(p=>ok({lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy}),()=>fail(Error('Разрешите геолокацию и повторите сканирование')),{timeout:15000,enableHighAccuracy:true}))
   busy=false;return await call(op,pos)
  }
 }catch(e){if(state){month=state.month;period=state.period;const input=$('month');if(input)input.value=month}
  if(modal.open&&$('problem'))$('problem').textContent=e.message
  else toast(e.message)
 }finally{busy=false}
}
const person=(r,i=0)=>'<div class="person"><span class="avatar a'+(i%5)+'">'+esc(r.name.split(' ').slice(0,2).map(s=>s[0]).join(''))+'</span><b>'+esc(r.name)+'</b></div>'
const sum=(list,k)=>list.reduce((v,r)=>v+r[k],0)
const count=(n,a,b,c)=>n+' '+(n%100>=11&&n%100<=14?c:n%10===1?a:n%10>=2&&n%10<=4?b:c)
const stat=(k,label,v,note)=>'<div class="card stat"><div>'+icon(k)+label+'</div><strong>'+v+'</strong><small>'+note+'</small></div>'
const range=()=>{const [a,z]=windowFor(month,period);return short(a)+' — '+short(z-1)}
function status(r){
 if(r.open)return ['on','На смене']
 if(r.shifts.some(s=>date(s.end)===today()))return ['done','Завершил смену']
 const p=state.plan.find(x=>x.employee_id===r.id&&x.work_date===today())
 if(p?.planned_start&&p.planned_start.slice(0,5)<hm(Date.now()))return ['late','Нет отметки']
 return ['off',p?.planned_start?'По графику':'Вне смены']
}
function activeRows(){return state.rows.filter(r=>(filter==='all'||status(r)[0]===filter)&&r.name.toLowerCase().includes(query.toLowerCase()))}
function table(headers,lines){return '<div class="table"><div class="tr th">'+headers.map(x=>'<div>'+x+'</div>').join('')+'</div>'+lines.map(row=>'<div class="tr">'+row.map((v,i)=>'<div data-label="'+headers[i]+'">'+v+'</div>').join('')+'</div>').join('')+(lines.length?'':'<p class="empty">Записей нет</p>')+'</div>'}
function roster(){
 const manager=state.manager
 return table(['Сотрудник','Статус','Приход','В смене',''],activeRows().sort((a,b)=>Number(!!b.open)-Number(!!a.open)).map((r,i)=>{
  const [k,s]=status(r),last=r.shifts.filter(s=>date(s.end)===today()).at(-1)
  return [person(r,i),'<span class="status '+k+'">'+s+'</span>',r.open?(date(r.open)===today()?'':short(r.open)+' · ')+hm(r.open):last?hm(last.start):'—',r.open?'<span data-clock="'+Date.parse(r.open)+'">'+duration(Date.now()-Date.parse(r.open))+'</span>':last?duration(last.end-last.start):'—',btn('detail','', 'ChevronRight','round',r.id)]
 }))
}
function graph(){
 const end=Date.parse(today()+'T00:00+03:00')+day
 const bars=Array.from({length:7},(_,i)=>{
 const t=end-(7-i)*day
 const value=state.week[i]/3600000
 return {value,t}
 })
 const max=Math.max(1,...bars.map(x=>x.value))
 return '<div class="chart">'+bars.map(({value,t},i)=>'<div title="'+short(t)+' · '+value.toFixed(2)+' ч"><svg viewBox="0 0 34 78" preserveAspectRatio="none"><rect width="34" height="78" rx="6" fill="#ffffff15"/><rect y="'+(78-value/max*77)+'" width="34" height="'+value/max*77+'" rx="5" fill="'+(i===6?'#ccfc80':'#69bb99')+'"/></svg>'+date(t).slice(-2)+'</div>').join('')+'</div>'
}
function home(){
 const {rows,manager}=state,n=rows.filter(x=>x.open).length,r=rows[0]
 const late=rows.filter(x=>status(x)[0]==='late').length
 const live=manager?'<span class="big">'+n+' <em>/ '+rows.filter(r=>r.active).length+'</em></span>':r.open?'<span class="big timer" data-clock="'+Date.parse(r.open)+'">'+duration(Date.now()-Date.parse(r.open))+'</span>':'<span class="big timer">Вне смены</span>'
 const top='<section class="summary"><div class="hero"><div><div class="heroLabel"><i></i>'+(manager?'Сейчас на смене':'Моя смена')+'</div>'+live+'<small>'+(manager?late?count(late,'человек без отметки','человека без отметки','человек без отметки'):'Все отметки в порядке':r.open?'Вход в '+hm(r.open):'Сканируйте метку для входа')+'</small></div><div class="plot">Часы за 7 дней'+graph()+'</div></div>'+
 stat('Clock3','Отработано',duration(sum(rows,'ms')),count(sum(rows.map(x=>({n:x.shifts.length})),'n'),'смена','смены','смен')+' · '+range())+
 stat('Wallet',manager?'ФОТ за месяц':'Начислено',money(sum(rows,'pay')),'По закрытым сменам')+'</section>'
 if(!manager)return top+'<section class="card"><div class="line"><h2>Мои отметки</h2>'+(demo?btn(r.open?'check-out':'check-in',r.open?'Отметить уход':'Отметить вход','Radio','primary'):'')+'</div>'+shiftTable([r])+'</section>'
 if(!rows.length)return top+'<section class="card settings"><h2>Добавьте первого сотрудника</h2><p>'+(demo?'Это локальная демонстрация. Изменения хранятся только в этом браузере. Используйте вымышленные данные.':'Создайте профиль и укажите часовую ставку.')+'</p>'+btn('create','Добавить сотрудника','Plus','primary')+(demo?btn('reset','Загрузить демопример','Users','soft'):'')+'</section>'
 return top+'<section class="card"><div class="line"><h2>Присутствие</h2><label class="find">'+icon('Search')+'<input id="find" placeholder="Поиск сотрудника" value="'+esc(query)+'"></label></div><div class="chips">'+[['all','Все',rows.length],['on','На смене',n],['late','Без отметки',late]].map(([k,t,v])=>btn('filter',t+' <small>'+v+'</small>','',filter===k?'selected':'',k)).join('')+'</div><div id="roster">'+roster()+'</div></section>'
}
function shiftTable(rows){
 return table(['Сотрудник','Начало','Окончание','Часы','Начислено',''],rows.flatMap(r=>r.shifts.map(s=>({r,s}))).sort((a,b)=>b.s.start-a.s.start).map(({r,s})=>[person(r,state.rows.indexOf(r)),short(s.start)+' · '+hm(s.start),short(s.end)+' · '+hm(s.end),duration(s.duration),money(s.amount),state.manager?btn('correct','','Pencil','round',r.id+'|'+s.id):'']))
}
function payment(){
 const {rows,manager}=state
 return '<div class="line"><div class="chips">'+btn('period','14 — 27','',period==='first'?'selected':'','first')+btn('period','28 — 13','',period==='second'?'selected':'','second')+'</div><b>'+range()+' включительно</b></div><section class="summary equal">'+stat('Wallet','Начислено',money(sum(rows,'pay')+sum(rows,'bonus')),'С премиями')+stat('CircleCheck','Выплачено',money(sum(rows,'paid')),'Включая авансы')+stat('Banknote','Остаток',money(sum(rows,'due')),'За выбранный период')+'</section><section class="card"><div class="line"><h2>Ведомость</h2><div>'+bare('print','Printer','Печать / PDF')+btn('excel','Excel','Download','soft')+btn('csv','CSV','','soft')+'</div></div>'+table(['Сотрудник','Часы','Премии','Выплачено','Остаток',''],rows.map((r,i)=>[person(r,i),duration(r.ms),money(r.bonus),money(r.paid)+'<small class="paystate">'+(r.due<0?'Переплата':r.due===0?(r.paid?'Выплачено':'Нет начислений'):r.paid?'Частично':'Не выплачено')+'</small>','<b>'+money(r.due)+'</b>',btn('finance',r.locked?'Закрыт':'Расчёт','ChevronRight','soft',r.id)]))+'<p>Выплаты отражают уже выданные суммы. Переводы денег не выполняются.</p></section>'
}
function page(){
 const {rows,plan,manager}=state
 if(tab==='home')return home()
 if(tab==='pay')return payment()
 if(tab==='settings')return '<section class="card settings"><h2>'+esc(state.name)+'</h2><p>'+(manager?'Руководитель':'Сотрудник')+' · Москва, UTC+3</p>'+btn('theme','Сменить тему','Moon','soft')+(demo?btn('switch',manager?'Кабинет сотрудника':'Кабинет руководителя','UserRound','soft')+btn('empty','Начать с пустой команды','Plus','soft')+btn('reset','Загрузить демопример','RefreshCw','soft'):btn('logout','Выйти','LogOut','soft'))+'<p>'+(demo?'Учебные данные хранятся только в этом браузере.':'Для регистрации входа и ухода приложите телефон к NFC-метке и разрешите доступ к геопозиции.')+'</p></section>'
 if(tab==='history')return '<section class="card"><h2>Журнал операций</h2>'+table(['Сотрудник','Действие','Дата','Сумма','Комментарий',''],state.history.map(h=>[esc(rows.find(r=>r.id===h.id)?.name),esc(labels[h.entry]||h.entry)+(h.key?' · '+esc(h.key.split('/')[0])+(h.key.endsWith('/first')?' (14–27)':' (28–13)'):''),short(h.time)+' '+hm(h.time),h.amount?money(h.amount):'—',esc(h.reason),h.entry==='payment'?(h.reversed?'Отменена':manager?btn('reverse','Отменить','','soft',h.id+'|'+h.target):''):'']))+'</section>'
 if(tab==='team')return '<section class="card"><div class="line"><h2>Команда · '+rows.length+'</h2>'+btn('create','Добавить сотрудника','Plus','primary')+'</div>'+table(['Сотрудник','Ставка','Часы','Начислено',''],rows.map((r,i)=>[person(r,i),money(r.rate)+'/ч',duration(r.ms),money(r.pay),btn('rate','Ставка','Pencil','soft',r.id)]))+'</section>'
 if(tab==='time')return '<section class="card"><div class="line"><h2>Закрытые смены</h2>'+btn('excel','Excel','Download','soft')+'</div>'+shiftTable(rows)+'</section>'
 return calendar()
}
function render(){
 const boss=state.manager,items=Object.keys(navIcons).filter(k=>boss||k!=='team')
 const menu=k=>btn(k,names[k],navIcons[k],k===tab?'active':'')
 $('rail').innerHTML=logo+'<nav>'+items.map(menu).join('')+'</nav><div class="foot">'+(demo?btn('switch',boss?'Как сотрудник':'Как руководитель','RefreshCw','swap'):'')+person({name:state.name})+'<small>'+(boss?'Руководитель':'Сотрудник')+'</small></div>'
 $('bottom').innerHTML=['home','plan','time','pay'].map(menu).join('')+btn('more','Ещё','Menu')
 $('head').innerHTML='<div class="line"><div class="eyebrow">'+(demo?'<mark>Демо</mark>':'')+local(Date.now(),{weekday:'long',day:'numeric',month:'long'})+'</div><div class="tools">'+(demo?btn('switch',boss?'Руководитель':'Сотрудник','UserRound','soft'):'')+bare('refresh','RefreshCw','Обновить')+bare('theme',document.body.classList.contains('dark')?'Sun':'Moon','Сменить тему')+'</div></div><div class="line title"><h1>'+(tab==='home'&&!boss?'Моя смена':names[tab])+'</h1><div class="tools">'+(!['settings','history','home'].includes(tab)?'<input type="month" id="month" value="'+month+'" aria-label="Месяц начала">':'')+(boss&&['time','home','plan'].includes(tab)?btn('add',tab==='plan'?'Запланировать':'Добавить смену','Plus','primary'):'')+'</div></div>'
 $('view').innerHTML=page()
 document.querySelectorAll('button.round').forEach(b=>b.setAttribute('aria-label',b.dataset.act==='detail'?'Открыть карточку':'Редактировать'))
}
function show(title,html){
 modal.innerHTML='<div class="line"><h2>'+esc(title)+'</h2>'+bare('dismiss','X','Закрыть')+'</div>'+html+'<p id="problem" role="alert"></p>'
 if(!modal.open)modal.showModal()
}
function editor(op,raw){
 const [id,extra]=raw.split('|'),r=state.rows.find(x=>x.id===id)
 if(op==='detail'||op==='finance'){
  const pay=op==='finance'
  show(r.name,'<div class="details">'+[['Отработано',duration(r.ms)],['Начислено',money(r.pay)],...(pay?[['Премии',money(r.bonus)],['Выплаты',money(r.paid)],['Остаток',money(r.due)]]:[['Начало смены',r.open?short(r.open)+' '+hm(r.open):'—'],['Ставка',money(r.rate)+'/ч']])].map(([a,b])=>'<div class="line">'+a+'<b>'+b+'</b></div>').join('')+'</div><p>'+esc(r.warnings.join(' '))+'</p>'+(state.manager?(pay?(!r.locked?btn('bonus','Премия','Plus','soft',id):'')+(r.due>0?btn('payment','Учесть выплату','Wallet','primary',id):'')+(!r.locked?btn('lock','Закрыть период','ShieldCheck','soft',id):'<p>Начисления зафиксированы</p>'):btn('rate','Ставка','Pencil','soft',id)+btn('manual','Добавить смену','Plus','primary',id)):''))
  return
 }
 const shift=r?.shifts.find(s=>String(s.id)===extra),d=extra&&op==='plan'?extra:op==='plan'&&chosenDay?chosenDay:month===today().slice(0,7)?today():month+'-01'
 const plan=state.plan.find(x=>x.employee_id===id&&x.work_date===d)
 const endDay=op==='plan'&&plan?.planned_start&&plan?.planned_end<=plan.planned_start?date(Date.parse(d)+day):d
 const input=(key,title,val,type='datetime-local')=>'<label>'+title+'<input required type="'+type+'" name="'+key+'" value="'+esc(val)+'" '+(type==='number'?'step="0.01" min="0.01"':'')+'></label>'
 let fields=r?'<b>'+esc(r.name)+'</b>':'<label>Сотрудник<select required name="id">'+state.rows.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+'</option>').join('')+'</select></label>'
 if(op==='create')fields=input('full_name','ФИО','','text')+input('username','Логин латиницей','','text')+input('rate','Ставка за час, ₽','','number')+'<small>'+(demo?'Используйте только вымышленные данные.':'Пароль задаётся отдельно администратором.')+'</small>'
 else if(op==='reverse')fields+='<p>Вернуть в остаток '+money(state.history.find(h=>h.target===extra).amount)+'? Исходная запись останется в истории. Денежные средства не переводятся.</p>'
 else if(op==='rate')fields+=input('rate','Ставка за час, ₽',r.rate,'number')+'<small>Только для новых смен</small>'
 else if(op==='lock')fields+='<p>Зафиксировать '+money(r.pay+r.bonus)+' за '+range()+'? Изменять смены и премии за этот период больше нельзя.</p>'
 else if(['payment','bonus'].includes(op))fields+=input('amount',op==='payment'?'Уже выдано, ₽':'Премия, ₽',op==='payment'?r.due:'','number')+'<small>'+range()+' · Без перевода денег</small>'
 else fields+=input('start','Начало, МСК',shift?stamp(shift.start).slice(0,16):d+'T'+(op==='plan'&&plan?.planned_start?.slice(0,5)||'09:00'))+input('end','Окончание, МСК',shift?stamp(shift.end).slice(0,16):endDay+'T'+(op==='plan'&&plan?.planned_end?.slice(0,5)||'18:00'))
 show(op==='plan'?'Запланировать смену':names[op],'<form id="operation">'+fields+(op==='create'?'':'<label>Комментарий<input required maxlength="200" name="reason" placeholder="Укажите основание"></label>')+'<button class="primary">'+(op==='lock'?'Подтвердить закрытие':'Сохранить')+'</button></form>')
 const requestId=crypto.randomUUID()
 $('operation').onsubmit=e=>{
  e.preventDefault()
  const b=Object.fromEntries(new FormData(e.target))
  if(id)b.id=id
  if(op==='reverse')b.target=extra;else if(extra)b.shift=extra
  for(const k of ['rate','amount'])if(b[k])b[k]=Number(b[k])
  call(op,{...b,requestId})
 }
}
async function csv(excel=false){
 const list=[['С','По','ФИО','Часы','Начислено','Премия','Выплачено','Остаток'],...state.rows.map(r=>[date(windowFor(month,period)[0]),date(windowFor(month,period)[1]-1),r.name,+((r.ms/3600000).toFixed(4)),r.pay,r.bonus,r.paid,r.due])]
 if(excel){
  const detail=[['ФИО','Вход МСК','Выход МСК','Часы периода','Ставка, ₽','Начислено, ₽'],...state.rows.flatMap(r=>r.shifts.map(s=>[r.name,stamp(s.start).slice(0,19).replace('T',' '),stamp(s.end).slice(0,19).replace('T',' '),s.duration/3600000,s.rate,Math.round(s.amount*100)/100]))]
  list.push(['','','Итого',sum(state.rows,'ms')/3600000,...['pay','bonus','paid','due'].map(k=>Math.round(sum(state.rows,k)*100)/100)])
  const name='ПФЦ-'+month+'-'+period+'.xlsx'
  const bytes=await workbook(list,detail)
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)
  return
 }
 const content=list.map(row=>row.map((v,i)=>'"'+(i===2?String(v).replace(/^([\s=+@-])/,"'$1"):String(v).replace('.',',')).replaceAll('"','""')+'"').join(';')).join('\r\n')
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff',content],{type:'text/csv'}));a.download='ПФЦ-'+month+'-'+period+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
document.addEventListener('submit',e=>{if(e.target.id==='login'){e.preventDefault();call('login',Object.fromEntries(new FormData(e.target)))}})
document.oninput=e=>{if(e.target.id==='find'){query=e.target.value;$('roster').innerHTML=roster()}}
document.onchange=e=>{if(e.target.id==='month'&&e.target.value&&!busy){month=e.target.value;call()}}
document.onclick=e=>{
 const b=e.target.closest('[data-act]');if(!b)return
 const {act:a,id=''}=b.dataset
 if(a==='dismiss')return modal.close()
 if(busy)return
 if(a==='more')return show('Меню',Object.keys(navIcons).filter(k=>state.manager||k!=='team').map(k=>btn(k,names[k],navIcons[k],'option')).join(''))
 if(a==='theme'){localStorage.theme=document.body.classList.toggle('dark')?'dark':'light';return render()}
 if(a==='print')return window.print()
 if(a==='csv'||a==='excel')return csv(a==='excel').catch(()=>toast('Не удалось создать файл'))
 if(a==='pickday'){chosenDay=id;return render()}
 if(a==='filter'){filter=id;return render()}
 if(a==='period'){period=id;return call()}
 if(a==='refresh')return call()
 if(demo&&a==='switch'&&state.manager&&!state.rows.length)return toast('Сначала добавьте сотрудника')
 if(a==='empty'&&!confirm('Начать заново? Локальные демозаписи этого браузера будут удалены.'))return
 if(a==='add'&&!state.rows.length)return editor('create','')
 if(a==='reset'&&!confirm('Заменить изменения демонстрационными данными?'))return
 if(a==='empty'||a==='logout'||a==='reset'||a==='switch'||navIcons[a]){
  modal.close();tab=navIcons[a]?a:'home';filter='all';query=''
  if(tab==='home'||state.period!=='month'&&tab!=='pay')month=today().slice(0,7)
  const n=+today().slice(-2)
  period=tab==='pay'?(n>=14&&n<28?'first':'second'):'month'
  if(tab==='pay'&&n<14&&month===today().slice(0,7))month=date(Date.parse(today())-15*day).slice(0,7)
  window.scrollTo(0,0);return call(navIcons[a]?'view':a)
 }
 if(a==='check-in'||a==='check-out')return call(a)
 editor(a==='add'?tab==='plan'?'plan':'manual':a,id)
}
setInterval(()=>document.querySelectorAll('[data-clock]').forEach(x=>x.textContent=duration(Date.now()-Number(x.dataset.clock))),10000)
setInterval(()=>{if(state&&!document.hidden&&!modal.open&&!document.activeElement?.matches('input,select'))call()},30000)
if(!demo&&'serviceWorker' in navigator)navigator.serviceWorker.register('./worker.js').catch(()=>{})
call()
function calendar(){
 const [first,end]=windowFor(month,'month')
 const days=(end-first)/day,offset=(new Date(month+'-01').getUTCDay()+6)%7
 const plans=state.plan.filter(p=>p.work_date.startsWith(month))
 const dates=Array.from({length:days},(_,i)=>date(first+i*day))
 if(!dates.includes(chosenDay))chosenDay=dates.includes(today())?today():dates[0]
 const blocks=dates.map((d,i)=>{
  const items=plans.filter(x=>x.work_date===d&&x.planned_start)
  return btn('pickday',(i+1)+'<small>'+(items.length?items.length+' см.':'—')+'</small>','','calday '+(chosenDay===d?'chosen':'')+(d===today()?' current':''),d)
 }).join('')
 const body=state.rows.map((r,i)=>{
  const x=plans.find(p=>p.employee_id===r.id&&p.work_date===chosenDay)
  const kind={free_visit:'Свободный график',off:'Выходной',vacation:'Отпуск',sick:'Больничный'}
  return [person(r,i),esc(x?.planned_start?.slice(0,5)||kind[x?.status]||x?.status||'Нет смены'),esc(x?.planned_end?.slice(0,5)||'—'),Number(x?.planned_hours||0)+' ч',state.manager?btn('plan','',x?.planned_start?'Pencil':'Plus','round',r.id+'|'+chosenDay):'']
 })
 return '<section class="card"><div class="calendar">'+['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d=>'<b>'+d+'</b>').join('')+'<span></span>'.repeat(offset)+blocks+'</div><h2>'+local(chosenDay,{weekday:'long',day:'numeric',month:'long'})+'</h2>'+table(['Сотрудник','Начало','Конец','План',''],body)+'</section>'
}
