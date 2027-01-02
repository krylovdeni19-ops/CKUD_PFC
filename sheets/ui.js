const $=id=>document.getElementById(id)
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:2})+' ₽'
const hours=n=>(n/3600000).toFixed(2)+' ч'
const date=t=>new Date(t).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})
$('month').value=new Date(Date.now()+10800000).toISOString().slice(0,7)
let data,tab='Обзор',busy=false,edit,action=new URLSearchParams(location.search).get('action')
function notice(s,error=false){$('msg').className=error?'error':'';$('msg').textContent=s}
async function call(op='view',params={}){
 if(busy)return
 busy=true;$('period').disabled=$('month').disabled=$('csv').disabled=true
 try{
 const response=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...params,action:op,month:$('month').value,period:$('period').value})})
 const result=await response.json()
 if(result.error)throw Error(result.error)
 if(op==='logout'){location.replace('/');return}
 $('login').hidden=!result.login
 $('exit').hidden=$('panel').hidden=!!result.login
 if(result.login){$('user').textContent='';data=null;return}
 data=result
 if(op!=='view'){notice(data.message);$('edit').close();$('login').reset()}
 $('user').textContent=(data.demo?'ДЕМО · ':'')+data.name
 $('stamp').textContent='Обновлено в '+new Date().toLocaleTimeString('ru-RU')+' · Время смен по Москве. В расчёте только закрытые смены.'
 render()
 if(!data.manager&&['check-in','check-out'].includes(action)){
 const mark=action;action=null;history.replaceState({},'','/')
 notice('Проверяем местоположение…')
 const pos=data.demo?{}:await new Promise((ok,fail)=>navigator.geolocation.getCurrentPosition(p=>ok({lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy}),()=>fail(Error('Разрешите геолокацию и снова приложите телефон к метке')),{enableHighAccuracy:true,timeout:15000}))
 busy=false;return await call(mark,pos)
 }
 }catch(e){if($('edit').open)$('edit').close();notice(e.message,true)}
 finally{busy=false;$('period').disabled=$('month').disabled=false;$('csv').disabled=!data||data.month!==$('month').value||data.period!==$('period').value}
}
function rows(){return data.rows.filter(r=>r.name.toLowerCase().includes($('search').value.toLowerCase())&&(tab!=='На смене'||r.open))}
function bounds(){
 const [y,m]=data.month.split('-').map(Number)
 const d=(offset,day)=>new Date(Date.UTC(y,m-1+offset,day)).toLocaleDateString('ru-RU',{timeZone:'UTC'})
 return data.period==='first'?[d(0,14),d(0,27)]:data.period==='second'?[d(0,28),d(1,13)]:[d(0,1),d(1,0)]
}
function render(){
 $('range').textContent='Начисления за '+bounds().join(' — ')+' · включительно'+(tab==='График'?' · График за календарный месяц':'')
 const {manager,rows:all,plan}=data
 const sum=k=>all.reduce((a,r)=>a+r[k],0)
 $('title').textContent=manager?'Рабочее время':'Мои смены'
 $('search').hidden=!manager
 $('stats').innerHTML=[[manager?'На смене сейчас':'Статус',manager?all.filter(r=>r.open).length:all[0]?.open?'На смене':'Вне смены'],['Отработано',hours(sum('ms'))],[manager?'ФОТ за период':'Начислено',money(sum('pay'))]].map(([k,v])=>'<article><small>'+k+'</small><strong>'+v+'</strong></article>').join('')
 $('tabs').innerHTML=(manager?['Обзор','На смене','Табель','График','Команда']:['Обзор','Табель','График']).map(t=>'<button class="'+(tab===t?'active':'')+'">'+t+'</button>').join('')
 $('list').innerHTML=rows().map(r=>{
 const button=(k,v)=>'<button data-op="'+k+'" data-id="'+esc(r.id)+'">'+v+'</button>'
 const heading='<div><b>'+esc(r.name)+'</b><small>'+(r.active?'':'Архив · ')+money(r.rate)+'/ч</small></div>'
 const warnings=r.warnings.length?'<small>'+esc(r.warnings.join(' · '))+'</small>':''
 const body=tab==='График'?'<div>'+plan.filter(x=>x.employee_id===r.id).sort((a,b)=>a.work_date.localeCompare(b.work_date)).map(x=>esc([x.work_date,x.planned_start,x.planned_end,x.status,x.note].join(' '))).join('<br>')+'</div>'+(manager?button('plan','Назначить смену'):''):
 tab==='Команда'?button('rate','Изменить ставку'):
 tab==='Табель'?'<div>'+r.shifts.map(s=>date(s.start)+' → '+date(s.end)+' · '+hours(s.duration)+' · '+money(s.amount)).join('<br>')+'</div>'+(manager?button('manual','Добавить смену'):''):
 r.open?'<span class="on">На смене с '+date(r.open)+'</span>':'<small>Вне смены</small>'
 return '<article>'+heading+body+(tab==='График'?'':'<b>'+hours(r.ms)+' · '+money(r.pay)+'</b>')+warnings+'</article>'
 }).join('')||'<article>Нет записей</article>'
}
$('login').onsubmit=e=>{e.preventDefault();call('login',Object.fromEntries(new FormData(e.target)))}
$('exit').onclick=()=>call('logout')
$('tabs').onclick=e=>{if(e.target.tagName==='BUTTON'){tab=e.target.textContent;render()}}
$('period').onchange=$('month').onchange=()=>call()
$('search').oninput=render
$('list').onclick=e=>{
 const {op,id}=e.target.dataset
 if(!op)return
 edit={op,id}
 $('change').reset()
 $('caption').textContent=e.target.textContent+' · '+data.rows.find(x=>x.id===id).name
 $('fields').innerHTML=op==='rate'?'<label>Ставка, ₽/ч<input name="rate" type="number" step=".01" min="0" required></label>':'<label>Начало, МСК<input type="datetime-local" name="start" required></label><label>Конец, МСК<input type="datetime-local" name="end" required></label>'
 $('edit').showModal()
}
$('cancel').onclick=()=>$('edit').close()
$('change').onsubmit=e=>{e.preventDefault();const p=Object.fromEntries(new FormData(e.target));call(edit.op,{...p,id:edit.id,rate:Number(p.rate)})}
$('csv').onclick=()=>{
 const table=[['С','По включительно','ID','ФИО','Часы','Начислено, руб.'],...data.rows.map(r=>[...bounds(),String(r.id),r.name,(r.ms/3600000).toFixed(4).replace('.',','),String(r.pay).replace('.',',')])]
 const csv=table.map(row=>row.map(v=>'"'+v.replace(/^([\s=+@-])/,"'$1").replaceAll('"','""')+'"').join(';')).join('\r\n')
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv'}));a.download='Ведомость-'+bounds().join('_')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
call()
setInterval(()=>{if(data&&!document.hidden&&!$('edit').open)call()},30000)
