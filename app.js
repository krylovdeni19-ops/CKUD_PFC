const diagnosticHint = document.getElementById("loginHint");
if (diagnosticHint) diagnosticHint.textContent = "JavaScript запустился. Проверяем восстановление сессии…";
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// Подключение Supabase. Publishable key предназначен для клиентского приложения.
// Безопасность данных обеспечивается RLS-политиками в базе.
const SUPABASE_URL = "https://lyuyylmejmukcdgnugdg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dvNiMzz9AnqZdYB8zWQ-Rw_g3VyG2Sy";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    // Сохраняем вход на этом устройстве после закрытия Safari/вкладки.
    persistSession: true,
    // Явное постоянное хранилище для установленного веб-приложения iOS.
    storage: window.localStorage,
    storageKey: "ckud-pfc-auth-v1",
    autoRefreshToken: true,
    detectSessionInUrl: false
  }
});

const $ = id => document.getElementById(id);
let currentUser = null;
let currentProfile = null;
let todayEvents = [];
let managerProfiles = [];
let managerEvents = [];
let reportEvents = [];
let reportProfiles = [];
let allEmployeeProfiles = [];
let reportTotals = new Map();
let scheduleRows = [];
let schedulePatterns = [];
let calendarShifts = [];
let calendarDays = 30;
let scheduleViewMode = "calendar";
let coverageSelectedDate = "";
let scheduleDayStatuses = [];
let coverageEvents = [];
let managerPageDataLoaded = {};
let calendarStart = new Date();
let reportDayStatuses = [];
let employeePayTerms = [];
let payrollRows = [];
const LATE_GRACE_MINUTES=15, EARLY_GRACE_MINUTES=15;
const DEFAULT_SHIFT_START='09:00', DEFAULT_SHIFT_END='21:00', DEFAULT_BREAK_MINUTES=60;
const WEEKDAYS = ["Вс", "Пн", "Вт", "Ср", "Чт", "Пт", "Сб"];

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 3200);
}
function show(view) {
  ["loginView", "employeeView", "managerView"].forEach(id => {
    $(id).hidden = id !== view;
  });
  $("bottomNav").hidden = true;
  $("managerBottomNav").hidden = true;
}
function localDayBounds() {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}
function formatTime(value) {
  return new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit", minute: "2-digit"
  }).format(new Date(value));
}
function formatDate(value) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "2-digit", month: "2-digit", year: "numeric"
  }).format(new Date(value));
}
function eventLabel(type) {
  return type === "check_in" ? "Приход" : "Уход";
}
async function loadProfile(user) {
  const { data, error } = await db
    .from("profiles")
    .select("id, full_name, role, is_active")
    .eq("id", user.id)
    .single();
  if (error) throw error;
  if (!data.is_active) throw new Error("Учётная запись отключена. Обратитесь к руководителю.");
  return data;
}
async function loadEmployeeView() {
  const now=new Date(),today=localDateInput(now),monthStart=new Date(now.getFullYear(),now.getMonth(),1),from=localDateInput(monthStart);
  const until=localDateInput(addDays(now,14));
  const [eventsResult,shiftsResult]=await Promise.all([
    db.from("attendance_events").select("id,event_type,occurred_at").eq("user_id",currentUser.id).gte("occurred_at",new Date(monthStart.getTime()-86400000).toISOString()).order("occurred_at",{ascending:true}),
    db.from("employee_shifts").select("id,shift_date,start_time,end_time,break_minutes").eq("employee_id",currentUser.id).gte("shift_date",from).lte("shift_date",until).order("shift_date")
  ]);
  if(eventsResult.error)throw eventsResult.error;if(shiftsResult.error)throw shiftsResult.error;
  const history=eventsResult.data||[],shifts=shiftsResult.data||[];
  const {start,end}=localDayBounds();todayEvents=history.filter(e=>e.occurred_at>=start&&e.occurred_at<end);
  const last=history[history.length-1],onShift=last?.event_type==="check_in";
  $("employeeName").textContent=currentProfile.full_name;
  $("statusPill").textContent=onShift?"На смене":"Не на смене";$("statusPill").classList.toggle("on",onShift);
  $("heroStatus").textContent=onShift?"На работе":"Не на работе";$("heroTime").textContent=onShift?formatTime(last.occurred_at):"—";
  $("heroCaption").textContent=onShift?"Смена открыта. Не забудьте отметить уход.":"Отметьтесь у входа, чтобы начать смену";
  const firstIn=todayEvents.find(e=>e.event_type==="check_in"),lastOut=[...todayEvents].reverse().find(e=>e.event_type==="check_out");
  $("arrivalTime").textContent=firstIn?formatTime(firstIn.occurred_at):"—:—";$("departureTime").textContent=lastOut?formatTime(lastOut.occurred_at):"—:—";
  const upcoming=shifts.filter(s=>s.shift_date>=today&&s.shift_date+"T"+s.start_time>today+"T"+now.toTimeString().slice(0,8)).sort((a,b)=>(a.shift_date+a.start_time).localeCompare(b.shift_date+b.start_time));
  const next=upcoming[0];
  $("employeeNextShift").innerHTML=next?`<b>${formatDate(next.shift_date+"T12:00:00")}</b><strong>${next.start_time.slice(0,5)}–${next.end_time.slice(0,5)}</strong>`:'<span class="empty">Следующая смена пока не назначена</span>';
  const weekEnd=localDateInput(addDays(now,6)),week=shifts.filter(s=>s.shift_date>=today&&s.shift_date<=weekEnd);
  $("employeeWeekSchedule").innerHTML=week.length?week.map(s=>`<div class="employee-week-row"><span>${new Intl.DateTimeFormat("ru-RU",{weekday:"short",day:"numeric",month:"short"}).format(new Date(s.shift_date+"T12:00:00"))}</span><b>${s.start_time.slice(0,5)}–${s.end_time.slice(0,5)}</b></div>`).join(""):'<div class="empty">На ближайшие 7 дней смен нет</div>';
  const shiftByDay=new Map();for(const s of shifts){if(s.shift_date>=from&&s.shift_date<=today){if(!shiftByDay.has(s.shift_date))shiftByDay.set(s.shift_date,[]);shiftByDay.get(s.shift_date).push(s);}}
  const eventsByDay=new Map();let open=null,totalMinutes=0;
  for(const e of history){const d=localDateInput(new Date(e.occurred_at));if(e.event_type==="check_in"){open=e;if(!eventsByDay.has(d))eventsByDay.set(d,[]);eventsByDay.get(d).push({in:e,out:null});}else if(open){const st=new Date(open.occurred_at),en=new Date(e.occurred_at);totalMinutes+=Math.max(0,Math.round((en-st)/60000));const day=localDateInput(st),arr=eventsByDay.get(day)||[];const pair=[...arr].reverse().find(x=>x.in.id===open.id);if(pair)pair.out=e;open=null;}}
  if(open)totalMinutes+=Math.max(0,Math.round((now-new Date(open.occurred_at))/60000));
  const minsFmt=n=>Math.floor(n/60)+" ч "+String(n%60).padStart(2,"0")+" мин";
  let lateCount=0,earlyCount=0;const deviations=[];
  for(const [day,dayShifts] of shiftByDay){const pairs=eventsByDay.get(day)||[];for(const s of dayShifts){const planStart=new Date(day+"T"+s.start_time),planEnd=new Date(day+"T"+s.end_time),pair=pairs.find(x=>x.in&&!x._used);if(pair)pair._used=true;
    const arrival=pair?new Date(pair.in.occurred_at):null,departure=pair?.out?new Date(pair.out.occurred_at):null;
    const late=arrival?Math.max(0,Math.round((arrival-planStart)/60000)):0,early=departure?Math.max(0,Math.round((planEnd-departure)/60000)):0;
    if(late>=15){lateCount++;deviations.push({day,label:"Опоздание",minutes:late});}
    if(early>=15){earlyCount++;deviations.push({day,label:"Ранний уход",minutes:early});}
  }}
  $("employeeMonthHours").textContent=minsFmt(totalMinutes);$("employeeLateCount").textContent=lateCount;$("employeeEarlyCount").textContent=earlyCount;
  $("employeeDeviationHistory").innerHTML=deviations.length?deviations.sort((a,b)=>b.day.localeCompare(a.day)).map(d=>`<div class="employee-week-row"><span>${formatDate(d.day+"T12:00:00")} · ${d.label}</span><b>${minsFmt(d.minutes)}</b></div>`).join(""):'<div class="empty">Опозданий и ранних уходов нет</div>';
  $("historyList").innerHTML=history.length?[...history].reverse().map(e=>`<div class="history-row"><div><b>${eventLabel(e.event_type)}</b><small>${formatDate(e.occurred_at)}</small></div><strong>${formatTime(e.occurred_at)}</strong></div>`).join(""):'<div class="empty">В этом месяце отметок пока нет</div>';
  show("employeeView");
}
async function loadManagerView() {
  const { start, end } = localDayBounds(), todayKey = localDateInput();
  const [profilesResult, eventsResult, dayStatusResult, shiftsResult] = await Promise.all([
    db.from("profiles").select("id, full_name, role, is_active, username").eq("role", "employee").order("full_name"),
    db.from("attendance_events").select("id, user_id, event_type, occurred_at").gte("occurred_at", start).lt("occurred_at", end).order("occurred_at", { ascending: true }),
    db.from("employee_day_statuses").select("id,employee_id,status,from_date,to_date,comment").lte("from_date", todayKey).gte("to_date", todayKey),
    db.from("employee_shifts").select("id,employee_id,shift_date,start_time,end_time,break_minutes").eq("shift_date", todayKey)
  ]);
  for (const result of [profilesResult,eventsResult,dayStatusResult,shiftsResult]) if(result.error) throw result.error;
  allEmployeeProfiles=profilesResult.data||[];
  managerProfiles=allEmployeeProfiles.filter(p=>p.is_active);
  reportProfiles=allEmployeeProfiles;
  managerEvents=eventsResult.data||[];
  calendarShifts=shiftsResult.data||[];
  managerPageDataLoaded={today:true};
  renderTodayDashboard(managerEvents,calendarShifts,dayStatusResult.data||[],todayKey);
  const today=new Date(),dateValue=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
  $("todayLabel").textContent=new Intl.DateTimeFormat("ru-RU",{weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(today);
  if(!$("reportFrom").value)$("reportFrom").value=dateValue(today);
  if(!$("reportTo").value)$("reportTo").value=dateValue(today);
  setPayrollMonthDefaults();
  if(!$("correctionDate").value)$("correctionDate").value=localDateInput();
  show("managerView");
  $("managerBottomNav").hidden=false;
  await setManagerPage("today");
}
async function ensureManagerPageData(page) {
  if(managerPageDataLoaded[page]) return;
  if(page==="employees") {
    renderEmployeeAdmin();
  } else if(page==="schedule") {
    await loadScheduleData();
    setScheduleDefaults();
    setupDayStatusForm();
  } else if(page==="timesheet") {
    await loadReport();
    setupDayStatusForm();
  } else if(page==="corrections") {
    await Promise.all([loadCorrectionDay(),loadCorrectionAudit()]);
  } else if(page==="payroll") {
    const {data,error}=await db.from("employee_pay_terms").select("*").order("effective_from",{ascending:false});
    if(error) throw error;
    employeePayTerms=data||[];
    setupPayTermsEditor();
  }
  managerPageDataLoaded[page]=true;
}
function renderTodayDashboard(events,shifts,dayStatuses,todayKey){
  const now=new Date(),eventsByUser=new Map(),shiftsByUser=new Map();
  for(const e of events){if(!eventsByUser.has(e.user_id))eventsByUser.set(e.user_id,[]);eventsByUser.get(e.user_id).push(e);}
  for(const s of shifts.filter(x=>x.shift_date===todayKey)){if(!shiftsByUser.has(s.employee_id))shiftsByUser.set(s.employee_id,[]);shiftsByUser.get(s.employee_id).push(s);}
  const rows=managerProfiles.map(profile=>{
    const ev=eventsByUser.get(profile.id)||[],ss=(shiftsByUser.get(profile.id)||[]).sort((x,y)=>x.start_time.localeCompare(y.start_time));
    const ds=dayStatuses.find(x=>x.employee_id===profile.id);let open=false,first=null,lastOut=null;
    for(const e of ev){if(e.event_type==="check_in"){if(!first)first=e;open=true;}else if(open){lastOut=e;open=false;}}
    const arrival=first?new Date(first.occurred_at):null,departure=!open&&lastOut?new Date(lastOut.occurred_at):null;
    const ps=ss.length?new Date(todayKey+"T"+ss[0].start_time):null,pe=ss.length?new Date(todayKey+"T"+ss[ss.length-1].end_time):null;
    let status,kind,detail="";
    if(ds){status=ds.status==="sick_leave"?"Больничный":"Согласованный выходной";kind=ds.status==="sick_leave"?"sick":"timeoff";detail=ds.comment?escapeHtml(ds.comment):"Отсутствие согласовано руководителем";}
    else if(open){status="На работе";kind="on";detail="Приход "+formatTime(first.occurred_at);if(ps&&arrival>new Date(ps.getTime()+900000))detail+=" · Опоздание "+Math.floor((arrival-ps)/60000)+" мин";if(ss.length)detail+=" · Плановый уход "+ss[ss.length-1].end_time.slice(0,5);}
    else if(departure){status="Завершил";kind="done";detail="Приход "+(arrival?formatTime(arrival):"—")+" · Уход "+formatTime(departure);if(pe&&departure<new Date(pe.getTime()-900000))detail+=" · Ранний уход "+Math.floor((pe-departure)/60000)+" мин";}
    else if(!ss.length){status="Выходной по графику";kind="off";detail="Сегодня смена не запланирована";}
    else{const s=new Date(todayKey+"T"+ss[0].start_time),e=new Date(todayKey+"T"+ss[ss.length-1].end_time);if(now<new Date(s.getTime()+900000)){status="Ожидается";kind="expected";detail="Смена "+ss[0].start_time.slice(0,5)+"–"+ss[ss.length-1].end_time.slice(0,5);}else if(now<e){status="Не отметился";kind="missing";detail="Начало смены "+ss[0].start_time.slice(0,5);}else{status="Отсутствие";kind="absent";detail="Смена "+ss[0].start_time.slice(0,5)+"–"+ss[ss.length-1].end_time.slice(0,5)+" · отметок нет";}}
    return{profile,status,kind,detail,arrival,departure,ps,pe,hasShift:ss.length>0};
  });
  const n=k=>rows.filter(r=>r.kind===k).length;
  $("workingCount").textContent=n("on");$("finishedCount").textContent=n("done");
  $("scheduledCount").textContent=rows.filter(r=>r.hasShift&&!["sick","timeoff"].includes(r.kind)).length;$("expectedCount").textContent=n("expected");$("offCount").textContent=n("off")+n("sick")+n("timeoff");
  $("staffList").innerHTML=rows.length?rows.sort((x,y)=>({on:0,missing:1,absent:2,expected:3,done:4,off:5,timeoff:6,sick:7}[x.kind]??9)-({on:0,missing:1,absent:2,expected:3,done:4,off:5,timeoff:6,sick:7}[y.kind]??9)||x.profile.full_name.localeCompare(y.profile.full_name,"ru")).map(r=>'<div class="today-staff-row" data-today-kind="'+r.kind+'"><div class="today-staff-main"><div class="today-staff-name">'+escapeHtml(r.profile.full_name)+'</div><div class="today-staff-detail">'+r.detail+'</div><div class="today-staff-times">'+(r.hasShift?"План: "+r.ps.toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"})+"–"+r.pe.toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"}):"Без смены по графику")+(r.arrival?" · Приход: "+formatTime(r.arrival):"")+(r.departure?" · Уход: "+formatTime(r.departure):"")+'</div></div><span class="today-status '+r.kind+'">'+r.status+'</span></div>').join(""):'<div class="today-empty"><span>🎄</span><b>Пока нет сотрудников</b><small>Добавьте сотрудников, чтобы видеть ход смены.</small></div>';
  const attention=n("missing")+n("absent");$("todayAttention").innerHTML=attention?'<span class="today-attention-dot"></span><span><b>'+attention+' требуют внимания</b><small>Есть сотрудники без отметки или с отсутствием</small></span>':'<span class="today-attention-dot calm"></span><span><b>Всё спокойно</b><small>Нет пропущенных отметок по текущему графику</small></span>';
}

async function loadReport(){
 const from=$("reportFrom").value,to=$("reportTo").value;if(!from||!to||from>to){toast("Проверьте даты отчёта.");return;}
 const start=new Date(from+"T00:00:00"),end=new Date(to+"T00:00:00");end.setDate(end.getDate()+1);const fetchStart=new Date(start);fetchStart.setDate(fetchStart.getDate()-1);
 const [er,sr,dr]=await Promise.all([
  db.from("attendance_events").select("id,user_id,event_type,occurred_at").gte("occurred_at",fetchStart.toISOString()).lt("occurred_at",end.toISOString()).order("occurred_at",{ascending:true}),
  db.from("employee_shifts").select("id,employee_id,shift_date,start_time,end_time,break_minutes").gte("shift_date",from).lte("shift_date",to),
  db.from("employee_day_statuses").select("id,employee_id,status,from_date,to_date,comment,created_at,manager_id").lte("from_date",to).gte("to_date",from)
 ]);if(er.error)throw er.error;if(sr.error)throw sr.error;if(dr.error)throw dr.error;
 reportEvents=er.data||[];reportDayStatuses=dr.data||[];managerEvents=reportEvents.filter(e=>new Date(e.occurred_at)>=start&&new Date(e.occurred_at)<end);
 const byUser=new Map();for(const e of reportEvents){if(!byUser.has(e.user_id))byUser.set(e.user_id,[]);byUser.get(e.user_id).push(e);}
 const plans=new Map(),facts=new Map(),key=(id,d)=>id+":"+d,mins=(x,y)=>Math.max(0,Math.round((y-x)/60000));
 const totals=new Map(reportProfiles.map(p=>[p.id,{planned:0,minutes:0,shifts:0,late:0,early:0,absence:0,open:false,diff:0}]));
 for(const s of(sr.data||[])){const st=new Date(s.shift_date+"T"+s.start_time),en=new Date(s.shift_date+"T"+s.end_time),k=key(s.employee_id,s.shift_date);if(!plans.has(k))plans.set(k,{planned:0,break:0,starts:[],ends:[],count:0});const p=plans.get(k),br=Number(s.break_minutes??60);p.planned+=Math.max(0,mins(st,en)-br);p.break+=br;p.starts.push(st);p.ends.push(en);p.count++;}
 for(const p of reportProfiles){let open=null;for(const e of(byUser.get(p.id)||[])){if(e.event_type==="check_in")open=e;else if(open){const st=new Date(open.occurred_at),en=new Date(e.occurred_at),d=localDateInput(st);if(st>=start&&st<end){const k=key(p.id,d);if(!facts.has(k))facts.set(k,{minutes:0,first:st,last:en,count:0,open:false});const f=facts.get(k);f.minutes+=mins(st,en);if(st<f.first)f.first=st;if(en>f.last)f.last=en;f.count++;}open=null;}}
  if(open){const st=new Date(open.occurred_at);if(st>=start&&st<end){const k=key(p.id,localDateInput(st));if(!facts.has(k))facts.set(k,{minutes:0,first:st,last:null,count:0,open:true});const f=facts.get(k);f.minutes+=mins(st,new Date());f.open=true;}}
 }
 const statusFor=(id,d)=>reportDayStatuses.find(s=>s.employee_id===id&&s.from_date<=d&&s.to_date>=d);
 const fmt=n=>{const v=Math.abs(n);return(n<0?"−":"")+Math.floor(v/60)+" ч "+String(v%60).padStart(2,"0")+" мин";};
 const fmtDeviation=n=>{const v=Math.max(0,Number(n)||0),h=Math.floor(v/60),m=v%60;return h?(h+" ч"+(m?" "+m+" мин":"")):(m+" мин");};
 const keys=new Set([...plans.keys(),...facts.keys()]);
 for(const employee of reportProfiles){for(let d=new Date(from+"T12:00:00");d<=new Date(to+"T12:00:00");d.setDate(d.getDate()+1))keys.add(key(employee.id,localDateInput(d)));}
 for(const s of reportDayStatuses){const f=s.from_date>from?s.from_date:from,t=s.to_date<to?s.to_date:to;for(let d=new Date(f+"T12:00:00");d<=new Date(t+"T12:00:00");d.setDate(d.getDate()+1))keys.add(key(s.employee_id,localDateInput(d)));}
 const rows=[];
 for(const k of keys){const [id,date]=k.split(":"),p=plans.get(k)||{planned:0,break:0,starts:[],ends:[],count:0},f=facts.get(k)||{minutes:0,first:null,last:null,count:0,open:false},t=totals.get(id);if(!t)continue;
  const dayStatus=statusFor(id,date),plannedStart=p.starts.length?new Date(Math.min(...p.starts)):null,plannedEnd=p.ends.length?new Date(Math.max(...p.ends)):null,now=new Date();
  const rawLate=plannedStart&&f.first?mins(plannedStart,f.first):0,late=rawLate>=LATE_GRACE_MINUTES?rawLate:0;
  const rawEarly=!f.open&&plannedEnd&&f.last?mins(f.last,plannedEnd):0,early=rawEarly>=EARLY_GRACE_MINUTES?rawEarly:0;
  const absent=!dayStatus&&p.count>0&&f.count===0&&!f.open&&plannedEnd&&now>plannedEnd;
  const pending=!dayStatus&&p.count>0&&f.count===0&&!f.open&&plannedStart&&now>=new Date(plannedStart.getTime()+15*60000)&&now<=plannedEnd;
  if(!dayStatus){t.planned+=p.planned;t.minutes+=f.minutes;t.shifts+=f.count;t.late+=late;t.early+=early;t.absence+=absent?1:0;t.open=t.open||f.open;t.diff+=f.minutes-p.planned;}
  rows.push({id,date,name:reportProfiles.find(x=>x.id===id)?.full_name||"—",planned:p.planned,break:p.break,minutes:f.minutes,arrival:f.first,departure:f.last,late,early,absent,pending,open:f.open,dayStatus,excused:!!dayStatus});
 }
 reportTotals=totals;$("reportSummary").textContent=from===to?"За "+from:"За период "+from+" — "+to;
 $("reportList").innerHTML=reportProfiles.length?reportProfiles.map(p=>{const t=totals.get(p.id);return `<div class="staff-row"><div><b>${escapeHtml(p.full_name)}</b><small>План: ${fmt(t.planned)} · Факт: ${fmt(t.minutes)}<br>Опоздание: ${t.late} мин · Ранний уход: ${t.early} мин · Пропуски: ${t.absence}</small></div><span class="staff-status">${t.open?"В процессе":(t.diff>=0?"+":"")+fmt(t.diff)}</span></div>`;}).join(""):'<div class="empty">Нет сотрудников</div>';
 const status=r=>r.dayStatus?`<span class="report-status ${r.dayStatus.status==="sick_leave"?"status-sick":"status-timeoff"}">${r.dayStatus.status==="sick_leave"?"Больничный":"Отгул"}</span>`:r.absent?'<span class="report-status status-absent">Отсутствие</span>':r.pending?'<span class="report-status status-pending">Не отметился</span>':r.open?'<span class="report-status status-open">Открыта</span>':r.planned?'<span class="report-status status-closed">Закрыта</span>':'<span class="report-status status-neutral">Выходной по графику</span>';
 rows.sort((x,y)=>x.date.localeCompare(y.date)||x.name.localeCompare(y.name));
 $("timesheetTable").innerHTML=rows.length?`<table class="timesheet"><thead><tr><th>Дата / сотрудник</th><th>План / обед</th><th>Приход / уход</th><th>Факт / разница</th><th>Статус / откл.</th></tr></thead><tbody>${rows.map(r=>`<tr><td><b class="ts-date">${formatDate(r.date+"T12:00:00")}</b><small class="ts-name">${escapeHtml(r.name)}</small></td><td><b>${r.excused?"—":fmt(r.planned)}</b><small>Обед: ${r.excused?"—":(r.break?Math.floor(r.break/60)+" ч":"—")}</small></td><td><b>${r.arrival?new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Moscow"}).format(r.arrival):"—"}</b><small>Уход: ${r.departure?new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Moscow"}).format(r.departure):r.open?"Открыта":"—"}</small></td><td><b>${fmt(r.minutes)}</b><small>${r.open||r.pending||r.excused?"Разница: —":"Разница: "+(r.minutes-r.planned>=0?"+":"")+fmt(r.minutes-r.planned)}</small></td><td>${status(r)}<small class="ts-deviation">${r.late||r.early?`Опоздание: ${r.late?fmtDeviation(r.late):"—"} · Ранний уход: ${r.early?fmtDeviation(r.early):"—"}`:"Отклонений нет"}</small></td></tr>`).join("")}</tbody></table>`:'<div class="empty">За выбранный период смен и отметок нет</div>';
 renderScheduleEditor();renderDayStatusList();
}
function localDateInput(date = new Date()) {
  const y=date.getFullYear(),m=String(date.getMonth()+1).padStart(2,"0"),d=String(date.getDate()).padStart(2,"0");
  return `${y}-${m}-${d}`;
}
function addDays(date,amount){const d=new Date(date.getFullYear(),date.getMonth(),date.getDate());d.setDate(d.getDate()+amount);return d;}
function setScheduleDefaults(){
  const today=localDateInput();
  ["patternFrom","generateFrom"].forEach(id=>{if(!$(id).value)$(id).value=today;});
  if(!$("generateTo").value)$("generateTo").value=localDateInput(addDays(new Date(),6));
  if(!$("cycleAnchor").value)$("cycleAnchor").value=today;
  if(!$("manualShiftDate").value)$("manualShiftDate").value=today;
  calendarStart=new Date();
}
async function loadScheduleData(){
  const [pr,sr]=await Promise.all([
    db.from("employee_schedule_patterns").select("*"),
    db.from("employee_shifts").select("id,employee_id,shift_date,start_time,end_time,break_minutes,note,shift_source").order("shift_date")
  ]);
  if(pr.error)throw pr.error;if(sr.error)throw sr.error;
  schedulePatterns=pr.data||[];calendarShifts=sr.data||[];
  renderScheduleEditor();
  const manualSelect=$("manualShiftEmployee");
  if(manualSelect){
    const previous=manualSelect.value;
    manualSelect.innerHTML=allEmployeeProfiles.filter(p=>p.is_active).map(p=>`<option value="${p.id}">${escapeHtml(p.full_name)}</option>`).join("");
    if(previous&&allEmployeeProfiles.some(p=>p.id===previous&&p.is_active))manualSelect.value=previous;
  }
  renderScheduleCalendar();
}
function renderScheduleEditor(){
  const select=$("scheduleEmployee");if(!select)return;
  const selected=select.value;
  select.innerHTML=allEmployeeProfiles.map(p=>`<option value="${p.id}">${escapeHtml(p.full_name)}${p.is_active?"":" (отключён)"}</option>`).join("");
  if(selected&&allEmployeeProfiles.some(p=>p.id===selected))select.value=selected;
  const pattern=schedulePatterns.find(p=>p.employee_id===select.value&&p.is_active);
  if(!pattern){updatePatternFields();return;}
  $("scheduleType").value=pattern.schedule_type;
  $("patternStart").value=pattern.default_start_time?.slice(0,5)||DEFAULT_SHIFT_START;
  $("patternEnd").value=pattern.default_end_time?.slice(0,5)||DEFAULT_SHIFT_END;
  $("patternBreak").value=pattern.default_break_minutes??DEFAULT_BREAK_MINUTES;
  $("patternFrom").value=pattern.effective_from||localDateInput();
  $("patternTo").value=pattern.effective_to||"";
  $("cycleAnchor").value=pattern.cycle_anchor_date||localDateInput();
  document.querySelectorAll("#scheduleWeekdays input").forEach(i=>i.checked=(pattern.work_weekdays||[1,2,3,4,5]).includes(Number(i.value)));
  updatePatternFields();
}
function updatePatternFields(){
  const type=$("scheduleType").value;
  $("scheduleWeekdays").hidden=type!=="5_2";
  $("scheduleCycle").hidden=!["2_2","3_3"].includes(type);
  $("scheduleTimes").hidden=type==="flexible";
}
async function saveSchedulePattern(){
  const employeeId=$("scheduleEmployee").value,type=$("scheduleType").value;
  if(!employeeId)throw new Error("Выберите сотрудника.");
  const from=$("patternFrom").value||localDateInput(),to=$("patternTo").value||null;
  if(to&&to<from)throw new Error("Дата окончания не может быть раньше даты начала.");
  const start=$("patternStart").value,end=$("patternEnd").value,br=Number($("patternBreak").value||0);
  if(type!=="flexible"&&(!start||!end||start>=end))throw new Error("Проверьте время начала и окончания смены.");
  if(!Number.isInteger(br)||br<0||br>600)throw new Error("Перерыв должен быть от 0 до 600 минут.");
  const weekdays=[...document.querySelectorAll("#scheduleWeekdays input:checked")].map(x=>Number(x.value));
  if(type==="5_2"&&!weekdays.length)throw new Error("Выберите хотя бы один рабочий день.");
  const existing=schedulePatterns.find(p=>p.employee_id===employeeId&&p.is_active);
  const payload={employee_id:employeeId,schedule_type:type,work_weekdays:type==="5_2"?weekdays:null,
    cycle_work_days:type==="2_2"?2:type==="3_3"?3:null,cycle_rest_days:type==="2_2"?2:type==="3_3"?3:null,
    cycle_anchor_date:["2_2","3_3"].includes(type)?$("cycleAnchor").value:null,
    default_start_time:type==="flexible"?null:start,default_end_time:type==="flexible"?null:end,
    default_break_minutes:br,effective_from:from,effective_to:to,is_active:true};
  const button=$("savePatternBtn");button.disabled=true;
  try{
    const result=existing?await db.from("employee_schedule_patterns").update(payload).eq("id",existing.id):await db.from("employee_schedule_patterns").insert(payload);
    if(result.error)throw result.error;
    toast("Шаблон графика сохранён.");await loadScheduleData();
  }finally{button.disabled=false;}
}
async function generateSchedule(){
  const employeeId=$("scheduleEmployee").value,from=$("generateFrom").value,to=$("generateTo").value;
  if(!employeeId||!from||!to||to<from)throw new Error("Выберите сотрудника и корректный период.");
  const button=$("generateScheduleBtn");button.disabled=true;
  try{
    const {data,error}=await db.rpc("generate_employee_shifts",{p_employee_id:employeeId,p_from_date:from,p_to_date:to});
    if(error)throw error;toast("Создано смен: "+data);await loadScheduleData();
  }finally{button.disabled=false;}
}
function resetManualShiftForm(){
  $("manualShiftId").value="";
  $("manualShiftHeading").textContent="Добавить смену";
  $("saveManualShift").textContent="Добавить смену";
  $("deleteManualShift").hidden=true;
  $("cancelShiftEdit").hidden=true;
  $("manualShiftDate").value=localDateInput();
  $("manualShiftStart").value=DEFAULT_SHIFT_START;
  $("manualShiftEnd").value=DEFAULT_SHIFT_END;
  $("manualShiftBreak").value=DEFAULT_BREAK_MINUTES;
  $("manualShiftNote").value="";
}
function openManualShiftForm(dateValue){
  resetManualShiftForm();
  if(dateValue)$("manualShiftDate").value=dateValue;
  $("cancelShiftEdit").hidden=false;
  $("manualShiftFormAnchor").scrollIntoView({behavior:"smooth",block:"center"});
}
function editManualShift(shiftId){
  const shift=calendarShifts.find(s=>s.id===shiftId);
  if(!shift)return;
  $("manualShiftId").value=shift.id;
  $("manualShiftEmployee").value=shift.employee_id;
  $("manualShiftDate").value=shift.shift_date;
  $("manualShiftStart").value=shift.start_time.slice(0,5);
  $("manualShiftEnd").value=shift.end_time.slice(0,5);
  $("manualShiftBreak").value=shift.break_minutes||0;
  $("manualShiftNote").value=shift.note||"";
  $("manualShiftHeading").textContent="Изменить смену";
  $("saveManualShift").textContent="Сохранить изменения";
  $("deleteManualShift").hidden=false;
  $("cancelShiftEdit").hidden=false;
  $("manualShiftFormAnchor").scrollIntoView({behavior:"smooth",block:"center"});
}
async function saveManualShift(){
  const id=$("manualShiftId").value,employeeId=$("manualShiftEmployee").value;
  const date=$("manualShiftDate").value,start=$("manualShiftStart").value,end=$("manualShiftEnd").value;
  const breakMinutes=Number($("manualShiftBreak").value||0),note=$("manualShiftNote").value.trim();
  if(!employeeId||!date||!start||!end)throw new Error("Заполните сотрудника, дату и время смены.");
  if(start>=end)throw new Error("Окончание смены должно быть позже начала.");
  const [sh,sm]=start.split(":").map(Number),[eh,em]=end.split(":").map(Number);
  const duration=eh*60+em-(sh*60+sm);
  if(!Number.isInteger(breakMinutes)||breakMinutes<0||breakMinutes>600||breakMinutes>duration)throw new Error("Проверьте продолжительность перерыва.");
  const payload={employee_id:employeeId,shift_date:date,start_time:start,end_time:end,break_minutes:breakMinutes,note:note||null,shift_source:"manual",pattern_id:null};
  const button=$("saveManualShift");button.disabled=true;
  try{
    const result=id
      ?await db.from("employee_shifts").update(payload).eq("id",id)
      :await db.from("employee_shifts").insert({...payload,created_by:currentUser.id});
    if(result.error)throw result.error;
    toast(id?"Смена обновлена.":"Смена добавлена.");
    resetManualShiftForm();
    await loadScheduleData();
  }finally{button.disabled=false;}
}
async function deleteManualShift(){
  const id=$("manualShiftId").value;
  if(!id)return;
  if(!confirm("Удалить эту смену из графика?"))return;
  const {error}=await db.from("employee_shifts").delete().eq("id",id);
  if(error)throw error;
  toast("Смена удалена.");
  resetManualShiftForm();
  await loadScheduleData();
}
function calendarRange(){
  if(calendarDays===30){
    const first=new Date(calendarStart.getFullYear(),calendarStart.getMonth(),1);
    const mondayOffset=(first.getDay()+6)%7;
    const gridStart=addDays(first,-mondayOffset);
    return {from:gridStart,to:addDays(gridStart,41),month:first};
  }
  const mondayOffset=(calendarStart.getDay()+6)%7;
  const from=addDays(calendarStart,-mondayOffset);
  return {from,to:addDays(from,calendarDays===14?13:6),month:from};
}
function renderScheduleCalendar(){
  if(scheduleViewMode==="coverage"){renderScheduleCoverage();return;}
  const host=$("scheduleCalendar");if(!host)return;
  const range=calendarRange();
  const total=calendarDays===30?42:calendarDays;
  const days=Array.from({length:total},(_,i)=>addDays(range.from,i));
  const active=allEmployeeProfiles.filter(p=>p.is_active);
  const fromKey=localDateInput(days[0]),toKey=localDateInput(days[days.length-1]);
  const periodShifts=calendarShifts.filter(s=>s.shift_date>=fromKey&&s.shift_date<=toKey);
  const scheduledPeople=new Set(periodShifts.map(s=>s.employee_id)).size;
  const manualCount=periodShifts.filter(s=>s.shift_source!=='generated').length;
  const insights=$('scheduleInsights');
  if(insights)insights.innerHTML=`<div class="schedule-insight"><span>Смен в периоде</span><b>${periodShifts.length}</b></div><div class="schedule-insight"><span>Сотрудников</span><b>${scheduledPeople}</b></div><div class="schedule-insight"><span>Вручную</span><b>${manualCount}</b></div>`;
  const grouped=new Map();
  calendarShifts.forEach(s=>{if(!grouped.has(s.shift_date))grouped.set(s.shift_date,[]);grouped.get(s.shift_date).push(s);});
  let personDays=0;
  host.classList.toggle("month-view",calendarDays===30);
  host.classList.toggle("week-view",calendarDays!==30);
  const weekdayHeader=["Пн","Вт","Ср","Чт","Пт","Сб","Вс"].map(x=>`<div class="calendar-weekday">${x}</div>`).join("");
  host.innerHTML=weekdayHeader+days.map(day=>{
    const key=localDateInput(day),shifts=grouped.get(key)||[];
    const people=new Set(shifts.map(s=>s.employee_id));personDays+=people.size;
    const cards=shifts.map(s=>{
      const p=active.find(x=>x.id===s.employee_id);if(!p)return "";
      return `<div class="calendar-shift"><b>${escapeHtml(p.full_name)}</b><span>${s.start_time.slice(0,5)}–${s.end_time.slice(0,5)}</span></div>`;
    }).join("");
    const outside=calendarDays===30&&day.getMonth()!==range.month.getMonth();
    const today=key===localDateInput(new Date());
    const visibleCount=calendarDays===30?3:99;
    const shiftItems=shifts.slice(0,visibleCount).map(s=>{
      const p=active.find(x=>x.id===s.employee_id);if(!p)return "";
      return `<button type="button" class="calendar-shift calendar-shift-button" data-shift-id="${s.id}" aria-label="Изменить смену ${escapeHtml(p.full_name)}"><b>${escapeHtml(p.full_name)}</b><span>${s.start_time.slice(0,5)}${s.shift_source==="generated"?" · шаблон":""}</span></button>`;
    }).join("");
    const more=shifts.length>visibleCount?`<small class="calendar-more">+${shifts.length-visibleCount} ещё</small>`:"";
    return `<section class="calendar-day ${outside?"outside-month":""} ${today?"is-today":""}" data-calendar-date="${key}">
      <header><b>${day.getDate()}</b><span>${people.size?people.size+" чел.":""}</span></header>
      <div class="calendar-day-shifts">${shiftItems||""}${more}</div>
      ${calendarDays!==30&&shifts.length===0?'<div class="calendar-empty">—</div>':""}
    </section>`;
  }).join("");
  const monthLabel=new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric"}).format(range.month);
  $("calendarSummary").textContent=calendarDays===30
    ? monthLabel.charAt(0).toUpperCase()+monthLabel.slice(1)+" · "+active.length+" активных сотрудников · "+personDays+" человеко-дней"
    : active.length+" активных сотрудников · "+personDays+" человеко-дней за период";
  document.querySelectorAll("[data-calendar-days]").forEach(b=>b.classList.toggle("active",Number(b.dataset.calendarDays)===calendarDays));
}

function coverageMinutes(value){const [h,m]=String(value||"00:00").split(":").map(Number);return h*60+(m||0);}
function coverageDuration(value){const h=Math.floor(value/60),m=value%60;return h?(h+" ч"+(m?" "+m+" мин":"")):(m+" мин");}
function renderScheduleCoverage(){
 const host=$("scheduleCoverage");if(!host)return;
 const active=allEmployeeProfiles.filter(p=>p.is_active);
 const range=calendarRange();
 const monthMode=calendarDays===30;
 const days=monthMode
  ?Array.from({length:new Date(range.month.getFullYear(),range.month.getMonth()+1,0).getDate()},(_,i)=>new Date(range.month.getFullYear(),range.month.getMonth(),i+1))
  :Array.from({length:calendarDays},(_,i)=>addDays(range.from,i));
 const keys=days.map(localDateInput);
 if(!keys.includes(coverageSelectedDate))coverageSelectedDate=keys.includes(localDateInput())?localDateInput():keys[0];
 const WINDOW_START=9*60,WINDOW_END=21*60,WINDOW_LENGTH=WINDOW_END-WINDOW_START;
 const DISPLAY_START=7*60,DISPLAY_END=24*60,DISPLAY_LENGTH=DISPLAY_END-DISPLAY_START;
 const now=new Date();
 const eventsByPersonDay=new Map();
 coverageEvents.forEach(e=>{const key=e.user_id+":"+localDateInput(new Date(e.occurred_at));if(!eventsByPersonDay.has(key))eventsByPersonDay.set(key,[]);eventsByPersonDay.get(key).push(e);});
 const dayAttendance=(employeeId,date,shifts)=>{
  const ev=eventsByPersonDay.get(employeeId+":"+date)||[];
  const pairs=[];let opened=null;
  ev.forEach(e=>{
   if(e.event_type==="check_in"&&!opened)opened=e;
   else if(e.event_type==="check_out"&&opened){pairs.push({in:new Date(opened.occurred_at),out:new Date(e.occurred_at)});opened=null;}
  });
  if(opened)pairs.push({in:new Date(opened.occurred_at),out:null});
  const unused=new Set(pairs.map((_,i)=>i)),assigned=new Map();
  shifts.slice().sort((a,b)=>a.start_time.localeCompare(b.start_time)).forEach(shift=>{
   if(!unused.size)return;
   const planned=coverageMinutes(shift.start_time);
   let best=-1,bestDistance=Infinity;
   unused.forEach(i=>{const actual=pairs[i].in.getHours()*60+pairs[i].in.getMinutes(),distance=Math.abs(actual-planned);if(distance<bestDistance){best=i;bestDistance=distance;}});
   if(best>=0){assigned.set(shift.id,pairs[best]);unused.delete(best);}
  });
  return{pairs,assigned,unmatched:[...unused].map(i=>pairs[i])};
 };
 const approvedFor=(employeeId,date)=>scheduleDayStatuses.find(x=>x.employee_id===employeeId&&x.from_date<=date&&x.to_date>=date);
 const stateFor=(employeeId,date,shift,pair)=>{
  if(pair)return pair.out?"worked":"working";
  const approved=approvedFor(employeeId,date);
  if(approved)return approved.status==="sick_leave"?"excused-sick":"excused-timeoff";
  if(new Date(date+"T"+shift.end_time)<=now)return "missed";
  return "planned";
 };
 const dayInfo=date=>{
  const absent=new Set(scheduleDayStatuses.filter(x=>x.from_date<=date&&x.to_date>=date).map(x=>x.employee_id));
  const shifts=calendarShifts.filter(s=>s.shift_date===date&&active.some(p=>p.id===s.employee_id));
  const covering=shifts.filter(s=>!absent.has(s.employee_id));
  const points=new Set([WINDOW_START,WINDOW_END]);
  covering.forEach(s=>{
   const a=Math.max(WINDOW_START,Math.min(WINDOW_END,coverageMinutes(s.start_time)));
   const rawEnd=coverageMinutes(s.end_time),b=Math.max(a,Math.min(WINDOW_END,rawEnd<=coverageMinutes(s.start_time)?1440:rawEnd));
   points.add(a);points.add(b);
  });
  const sorted=[...points].sort((a,b)=>a-b);let covered=0,gap=0,max=0;const segments=[];
  for(let i=0;i<sorted.length-1;i++){
   const a=sorted[i],b=sorted[i+1];if(b<=a)continue;
   const people=new Set(covering.filter(s=>coverageMinutes(s.start_time)<b&&(coverageMinutes(s.end_time)<=coverageMinutes(s.start_time)?1440:coverageMinutes(s.end_time))>a).map(s=>s.employee_id));
   const count=people.size;max=Math.max(max,count);if(count)covered+=b-a;else gap+=b-a;segments.push({start:a,end:b,count});
  }
  return{date,shifts,covered,gap,max,percent:Math.round(covered/WINDOW_LENGTH*100),segments};
 };
 const all=days.map(d=>dayInfo(localDateInput(d))),selected=dayInfo(coverageSelectedDate);
 const totalGap=all.reduce((n,x)=>n+x.gap,0),problemDays=all.filter(x=>x.gap>0).length,totalCovered=all.reduce((n,x)=>n+x.covered,0);
 const fmtClock=n=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
 const timeOf=d=>d?new Intl.DateTimeFormat("ru-RU",{hour:"2-digit",minute:"2-digit",timeZone:"Europe/Moscow"}).format(d):"";
 const tickValues=[7,9,12,15,18,21,24];
 const tickLabels=tickValues.map(h=>'<span style="left:'+((h*60-DISPLAY_START)/DISPLAY_LENGTH*100)+'%">'+(h===24?"00:00":String(h).padStart(2,"0")+":00")+'</span>').join("");
 const selectedName=new Intl.DateTimeFormat("ru-RU",{weekday:"long",day:"numeric",month:"long"}).format(new Date(coverageSelectedDate+"T12:00:00"));
 const labels={planned:"Плановая смена",missed:"Пропуск — нет отметок",working:"На работе — смена открыта",worked:"Отработал — приход и уход отмечены","excused-sick":"Больничный","excused-timeoff":"Согласованный выходной"};
 const employeeRows=active.map(p=>{
  const own=selected.shifts.filter(s=>s.employee_id===p.id).sort((a,b)=>a.start_time.localeCompare(b.start_time));
  const attendance=dayAttendance(p.id,coverageSelectedDate,own);
  const bars=own.map(s=>{
   const pair=attendance.assigned.get(s.id),state=stateFor(p.id,coverageSelectedDate,s,pair);
   const from=pair?pair.in: new Date(coverageSelectedDate+"T"+s.start_time);
   const to=pair?(pair.out||now):new Date(coverageSelectedDate+"T"+s.end_time);
   const a=Math.max(DISPLAY_START,from.getHours()*60+from.getMinutes());
   const rawB=to.getHours()*60+to.getMinutes(),b=Math.min(DISPLAY_END,rawB<a?1440:rawB);
   if(b<=a)return "";
   const left=(a-DISPLAY_START)/DISPLAY_LENGTH*100,width=(b-a)/DISPLAY_LENGTH*100;
   const actualText=pair?"Факт "+timeOf(pair.in)+"–"+(pair.out?timeOf(pair.out):"сейчас"):"План "+s.start_time.slice(0,5)+"–"+s.end_time.slice(0,5);
   const title=labels[state]+" · "+actualText+(pair?" · План "+s.start_time.slice(0,5)+"–"+s.end_time.slice(0,5):"");
   return '<div class="gantt-shift gantt-state-'+state+(pair?" gantt-actual":" gantt-planned")+'" style="left:'+left+'%;width:'+width+'%" title="'+title+'"><b>'+(pair?timeOf(pair.in)+"–"+(pair.out?timeOf(pair.out):"…"):s.start_time.slice(0,5)+"–"+s.end_time.slice(0,5))+'</b></div>';
  }).join("");
  const unmatched=attendance.unmatched.map(pair=>{
   const from=pair.in,to=pair.out||now,a=Math.max(DISPLAY_START,from.getHours()*60+from.getMinutes()),rawB=to.getHours()*60+to.getMinutes(),b=Math.min(DISPLAY_END,rawB<a?1440:rawB);
   if(b<=a)return "";
   return '<div class="gantt-shift gantt-state-'+(pair.out?"worked":"working")+' gantt-actual gantt-unplanned" style="left:'+((a-DISPLAY_START)/DISPLAY_LENGTH*100)+'%;width:'+((b-a)/DISPLAY_LENGTH*100)+'%" title="Фактическая отметка без плановой смены"><b>'+timeOf(from)+"–"+(pair.out?timeOf(pair.out):"…")+'</b></div>';
  }).join("");
  const states=own.map(s=>stateFor(p.id,coverageSelectedDate,s,attendance.assigned.get(s.id)));
  const label=attendance.pairs.length?(attendance.pairs.some(x=>!x.out)?"На работе":"Фактические отметки"):states.includes("missed")?"Пропуск":states.includes("excused-sick")?"Больничный":states.includes("excused-timeoff")?"Отгул":own.length?"По плану":"Нет смены";
  const hasAny=own.length>0||attendance.pairs.length>0;
  return '<div class="gantt-row"><div class="gantt-person">'+escapeHtml(p.full_name)+'<small class="gantt-person-state">'+label+'</small></div><div class="gantt-track">'+tickValues.map(h=>'<i style="left:'+((h*60-DISPLAY_START)/DISPLAY_LENGTH*100)+'%"></i>').join("")+bars+unmatched+(hasAny?"":'<span class="gantt-no-shift">Нет смены</span>')+'</div></div>';
 }).join("");
 const dayRows=all.map(x=>{
  const dateObj=new Date(x.date+"T12:00:00"),label=new Intl.DateTimeFormat("ru-RU",{weekday:"short",day:"numeric",month:"short"}).format(dateObj);
  const strip=x.segments.map(seg=>'<i class="'+(seg.count===0?"gap":seg.count>1?"overlap":"covered")+'" style="left:'+((seg.start-WINDOW_START)/WINDOW_LENGTH*100)+'%;width:'+((seg.end-seg.start)/WINDOW_LENGTH*100)+'%" title="'+fmtClock(seg.start)+"–"+fmtClock(seg.end)+": "+seg.count+" чел."+'"></i>').join("");
  return '<button type="button" class="coverage-day-row '+(x.date===coverageSelectedDate?"selected ":"")+(x.gap?"has-gap":"complete")+'" data-coverage-date="'+x.date+'"><span class="coverage-day-name">'+label+'</span><span class="coverage-mini-track">'+strip+'</span><b class="coverage-percent">'+x.percent+'%</b><small>'+(x.gap?"Не закрыто: "+coverageDuration(x.gap):"Полностью закрыто")+'</small></button>';
 }).join("");
 const monthMatrix=()=>{
  const header='<div class="month-gantt-corner">Сотрудник</div>'+days.map(d=>'<div class="month-gantt-dayhead '+(localDateInput(d)===localDateInput()?"today":"")+'"><b>'+d.getDate()+'</b><small>'+["вс","пн","вт","ср","чт","пт","сб"][d.getDay()]+'</small></div>').join("");
  const rows=active.map(p=>{
   const cells=days.map(d=>{
    const date=localDateInput(d),own=calendarShifts.filter(s=>s.employee_id===p.id&&s.shift_date===date).sort((a,b)=>a.start_time.localeCompare(b.start_time));
    const attendance=dayAttendance(p.id,date,own),approved=approvedFor(p.id,date);
    let state="off",tip="Нет плановой смены и отметок",short="";
    if(attendance.pairs.length){
     state=attendance.pairs.some(x=>!x.out)?"working":"worked";
     short=attendance.pairs.length>1?String(attendance.pairs.length):"●";
     tip="Факт: "+attendance.pairs.map(x=>timeOf(x.in)+"–"+(x.out?timeOf(x.out):"сейчас")).join(", ")+(own.length?" · План: "+own.map(s=>s.start_time.slice(0,5)+"–"+s.end_time.slice(0,5)).join(", "):" · Без плановой смены");
    }else if(approved){state=approved.status==="sick_leave"?"excused-sick":"excused-timeoff";short="—";tip=approved.status==="sick_leave"?"Больничный":"Согласованный выходной";}
    else if(own.length){
     const states=own.map(s=>stateFor(p.id,date,s,null));state=states.includes("missed")?"missed":"planned";short=own.length>1?String(own.length):"●";
     tip=(state==="missed"?"Пропуск — нет отметок · ":"План: ")+own.map(s=>s.start_time.slice(0,5)+"–"+s.end_time.slice(0,5)).join(", ");
    }
    return '<button type="button" class="month-gantt-cell state-'+state+'" data-coverage-date="'+date+'" title="'+escapeHtml(tip)+'">'+short+'</button>';
   }).join("");
   return '<div class="month-gantt-row"><div class="month-gantt-name">'+escapeHtml(p.full_name)+'</div>'+cells+'</div>';
  }).join("");
  return '<div class="month-gantt-scroll"><div class="month-gantt-grid" style="--month-days:'+days.length+'"><div class="month-gantt-header">'+header+'</div>'+rows+'</div></div><div class="month-gantt-hint">Нажмите на ячейку, чтобы открыть подробный график этого дня. Цвет показывает план, факт, пропуск или согласованное отсутствие.</div>';
 };
 const status=selected.gap?'<span class="coverage-alert">Не закрыто '+coverageDuration(selected.gap)+'</span>':'<span class="coverage-good">Все часы закрыты</span>';
 host.innerHTML='<div class="coverage-summary-grid"><div><small>Покрытие периода</small><b>'+Math.round(totalCovered/(days.length*WINDOW_LENGTH)*100)+'%</b></div><div><small>Дней с нехваткой</small><b>'+problemDays+' из '+days.length+'</b></div><div><small>Незакрытые часы</small><b>'+coverageDuration(totalGap)+'</b></div></div>'+
 '<section class="coverage-gantt-card"><div class="coverage-gantt-head"><div><small>ДЕТАЛЬНО ПО ДНЮ</small><h3>'+selectedName+'</h3></div>'+status+'</div>'+
 '<div class="coverage-legend"><span><i class="legend-planned"></i>План</span><span><i class="legend-missed"></i>Пропуск</span><span><i class="legend-working"></i>На работе</span><span><i class="legend-worked"></i>Факт отработан</span><span><i class="legend-excused"></i>Согласованное отсутствие</span></div>'+
 '<div class="gantt-scroll"><div class="gantt-time-ruler"><span class="gantt-ruler-label">Сотрудник</span><div>'+tickLabels+'</div></div>'+
 (employeeRows||'<div class="empty">Добавьте сотрудников, чтобы построить диаграмму.</div>')+'</div>'+
 '<p class="coverage-note">Плановые смены берутся из графика, включая добавленные и изменённые вручную. При наличии отметок отображается фактический интервал прихода и ухода; открытая смена продолжается до текущего времени. Если смена закончилась без отметок — красный пропуск. Исправления прихода и ухода руководителем также учитываются. Шкала 07:00–00:00; покрытие считается только за 09:00–21:00.</p></section>'+
 '<section class="coverage-period-card"><div class="coverage-period-heading"><div><small>'+(monthMode?"МЕСЯЧНЫЙ ОБЗОР":"ОБЗОР ПО ДНЯМ")+'</small><h3>'+(monthMode?"Гантт за месяц":"Покрытие по дням")+'</h3></div><span>'+(monthMode?"Все сотрудники и дни месяца":"Нажмите на день для подробностей")+'</span></div>'+
 (monthMode?monthMatrix():'<div class="coverage-days-list">'+dayRows+'</div>')+'</section>';
 host.querySelectorAll("[data-coverage-date]").forEach(b=>b.addEventListener("click",()=>{coverageSelectedDate=b.dataset.coverageDate;renderScheduleCoverage();}));
}
function setupDayStatusForm(){
 const el=$("dayStatusEmployee");if(!el)return;const prev=el.value;
 el.innerHTML=allEmployeeProfiles.filter(p=>p.is_active).map(p=>`<option value="${p.id}">${escapeHtml(p.full_name)}</option>`).join("");
 if(prev&&allEmployeeProfiles.some(p=>p.id===prev&&p.is_active))el.value=prev;
 if(!$("dayStatusFrom").value)$("dayStatusFrom").value=localDateInput();if(!$("dayStatusTo").value)$("dayStatusTo").value=localDateInput();renderDayStatusList();
}
function renderDayStatusList(){
 const host=$("dayStatusList");if(!host)return;
 host.innerHTML=reportDayStatuses.length?'<div class="section-title correction-subtitle">Назначенные отсутствия</div>'+reportDayStatuses.map(s=>{const n=reportProfiles.find(p=>p.id===s.employee_id)?.full_name||"Сотрудник";return `<div class="absence-entry"><div class="absence-entry-main"><b>${escapeHtml(n)} · ${s.status==="sick_leave"?"Больничный":"Отгул"}</b><small>${formatDate(s.from_date+"T12:00:00")} — ${formatDate(s.to_date+"T12:00:00")}${s.comment?" · "+escapeHtml(s.comment):""}</small></div><button class="secondary danger-button absence-delete" data-delete-day-status="${s.id}">Удалить</button></div>`;}).join(""):'<div class="hint">Назначенных отсутствий за выбранный период нет.</div>';
 host.querySelectorAll("[data-delete-day-status]").forEach(button=>button.addEventListener("click",()=>deleteDayStatus(button.dataset.deleteDayStatus).catch(e=>toast(e.message))));
}
async function deleteDayStatus(id){
 if(!id||!confirm("Удалить согласованное отсутствие? Табель пересчитается по графику."))return;
 const {error}=await db.from("employee_day_statuses").delete().eq("id",id);
 if(error)throw error;
 toast("Согласованное отсутствие удалено.");
 await loadReport();
}
async function saveDayStatus(){
 const employee_id=$("dayStatusEmployee").value,status=$("dayStatusType").value,from_date=$("dayStatusFrom").value,to_date=$("dayStatusTo").value,comment=$("dayStatusComment").value.trim();
 if(!employee_id||!from_date||!to_date||to_date<from_date)throw Error("Выберите сотрудника и корректный период.");
 const {error}=await db.from("employee_day_statuses").insert({employee_id,status,from_date,to_date,comment:comment||null,manager_id:currentUser.id});if(error)throw error;
 $("dayStatusComment").value="";toast(status==="sick_leave"?"Больничный назначен.":"Отгул назначен.");await loadReport();setupDayStatusForm();
}
async function refreshScheduleCalendar(){
  const range=calendarRange(),from=localDateInput(range.from),to=localDateInput(range.to);
  const fromDate=new Date(from+"T00:00:00"),toDate=new Date(to+"T00:00:00");toDate.setDate(toDate.getDate()+1);
  const [shiftResult,statusResult,eventResult]=await Promise.all([
    db.from("employee_shifts").select("id,employee_id,shift_date,start_time,end_time,break_minutes,note,shift_source").gte("shift_date",from).lte("shift_date",to).order("shift_date"),
    db.from("employee_day_statuses").select("id,employee_id,status,from_date,to_date").lte("from_date",to).gte("to_date",from),
    db.from("attendance_events").select("id,user_id,event_type,occurred_at").gte("occurred_at",fromDate.toISOString()).lt("occurred_at",toDate.toISOString()).order("occurred_at",{ascending:true})
  ]);
  if(shiftResult.error)throw shiftResult.error;if(statusResult.error)throw statusResult.error;if(eventResult.error)throw eventResult.error;
  calendarShifts=shiftResult.data||[];scheduleDayStatuses=statusResult.data||[];coverageEvents=eventResult.data||[];renderScheduleCalendar();
}

function localDateInput(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
function localDateTimeInput(value) {
  const d = new Date(value);
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function resetCorrectionForm() {
  $("correctionEventId").value = "";
  $("correctionType").value = "check_in";
  $("correctionTime").value = ($("correctionDate").value || localDateInput()) + "T09:00";
  $("correctionReason").value = "";
  $("correctionSaveBtn").textContent = "Добавить отметку";
  $("correctionCancelBtn").hidden = true;
}
async function loadCorrectionDay() {
  const employeeId = $("correctionEmployee")?.value;
  const dateValue = $("correctionDate")?.value || localDateInput();
  const select = $("correctionEmployee");
  if (!select) return;
  const previous = select.value;
  select.innerHTML = allEmployeeProfiles.map(p =>
    `<option value="${p.id}">${escapeHtml(p.full_name)}${p.is_active ? "" : " (отключён)"}</option>`
  ).join("");
  if (previous && allEmployeeProfiles.some(p => p.id === previous)) select.value = previous;
  if (!select.value) {
    $("correctionEvents").innerHTML = '<div class="empty">Сначала добавьте сотрудника</div>';
    return;
  }
  const start = new Date(dateValue + "T00:00:00");
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const { data, error } = await db.from("attendance_events")
    .select("id, user_id, event_type, occurred_at, source")
    .eq("user_id", select.value)
    .gte("occurred_at", start.toISOString())
    .lt("occurred_at", end.toISOString())
    .order("occurred_at", { ascending: true });
  if (error) throw error;
  const events = data || [];
  $("correctionEvents").innerHTML = events.length ? events.map(e => `
    <div class="history-row correction-row">
      <div><b>${eventLabel(e.event_type)}</b><small>${formatTime(e.occurred_at)} · ${e.source === "manager_manual" ? "Добавлено руководителем" : "NFC"}</small></div>
      <button class="secondary correction-edit" data-id="${e.id}">Изменить</button>
    </div>`).join("") : '<div class="empty">За эту дату отметок нет</div>';
  $("correctionEvents").querySelectorAll(".correction-edit").forEach(button => {
    button.addEventListener("click", () => {
      const event = events.find(e => String(e.id) === button.dataset.id);
      if (!event) return;
      $("correctionEventId").value = event.id;
      $("correctionType").value = event.event_type;
      $("correctionTime").value = localDateTimeInput(event.occurred_at);
      $("correctionReason").value = "";
      $("correctionSaveBtn").textContent = "Сохранить исправление";
      $("correctionCancelBtn").hidden = false;
      $("correctionReason").focus();
    });
  });
  if (!$("correctionEventId").value) resetCorrectionForm();
}
async function loadCorrectionAudit() {
  const { data, error } = await db.from("attendance_audit")
    .select("id, employee_id, manager_id, action, old_event_type, new_event_type, old_occurred_at, new_occurred_at, reason, created_at, employee:profiles!attendance_audit_employee_fkey(full_name), manager:profiles!attendance_audit_manager_fkey(full_name)")
    .order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  $("correctionAudit").innerHTML = data?.length ? data.map(a => `
    <div class="history-row">
      <div><b>${escapeHtml(a.employee?.full_name || "Сотрудник")}</b>
      <small>${a.action === "create" ? "Добавил" : "Исправил"} ${eventLabel(a.new_event_type)} · ${formatDate(a.new_occurred_at)} ${formatTime(a.new_occurred_at)}<br>Причина: ${escapeHtml(a.reason)}<br>Руководитель: ${escapeHtml(a.manager?.full_name || "—")}</small></div>
    </div>`).join("") : '<div class="empty">Корректировок пока нет</div>';
}
async function saveAttendanceCorrection() {
  const employeeId = $("correctionEmployee").value;
  const eventId = $("correctionEventId").value;
  const eventType = $("correctionType").value;
  const localValue = $("correctionTime").value;
  const reason = $("correctionReason").value.trim();
  if (!employeeId || !localValue || reason.length < 3) {
    toast("Выберите сотрудника, время и укажите причину (минимум 3 символа).");
    return;
  }
  const occurredAt = new Date(localValue);
  if (Number.isNaN(occurredAt.getTime())) {
    toast("Проверьте дату и время.");
    return;
  }
  const button = $("correctionSaveBtn");
  button.disabled = true;
  try {
    const { error } = await db.rpc("manager_correct_attendance", {
      p_action: eventId ? "update" : "create",
      p_employee_id: employeeId,
      p_event_id: eventId ? Number(eventId) : null,
      p_event_type: eventType,
      p_occurred_at: occurredAt.toISOString(),
      p_reason: reason
    });
    if (error) throw error;
    toast(eventId ? "Отметка исправлена." : "Отметка добавлена.");
    resetCorrectionForm();
    await loadManagerView();
    await setManagerPage("corrections");
  } finally {
    button.disabled = false;
  }
}

function renderEmployeeAdmin() {
  const host = $("employeeAdminList");
  const total=allEmployeeProfiles.length;
  const active=allEmployeeProfiles.filter(p=>p.is_active).length;
  const withLogin=allEmployeeProfiles.filter(p=>!!p.username).length;
  const stats=$("employeeStats");
  if(stats)stats.innerHTML=`<div class="employees-stat"><span>Всего</span><b>${total}</b></div><div class="employees-stat"><span>Активны</span><b>${active}</b></div><div class="employees-stat"><span>С доступом</span><b>${withLogin}</b></div>`;
  if (!allEmployeeProfiles.length) {
    host.innerHTML = '<div class="empty">Сотрудников пока нет</div>';
    return;
  }
  host.innerHTML = allEmployeeProfiles.map(p => `
    <div class="staff-row">
      <div><b>${escapeHtml(p.full_name)}</b><small>${p.is_active ? "Активен" : "Отключён"}${p.username ? " · Логин: " + escapeHtml(p.username) : " · Логин не назначен"}</small></div>
      <div class="employee-actions">
        ${!p.username ? `<button class="secondary employee-assign-login" data-id="${p.id}" data-name="${escapeHtml(p.full_name)}">Назначить логин</button>` : ""}
        <button class="secondary employee-toggle" data-id="${p.id}" data-active="${p.is_active ? "1" : "0"}">${p.is_active ? "Отключить" : "Включить"}</button>
      </div>
    </div>`).join("");
  host.querySelectorAll(".employee-assign-login").forEach(button => {
    button.addEventListener("click", async () => {
      const username = prompt("Введите логин для сотрудника " + button.dataset.name + " (латиница, 3–24 символа):");
      if (username === null) return;
      const normalized = username.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,24}$/.test(normalized)) {
        toast("Логин: 3–24 символа, только латинские буквы, цифры, точка, дефис и _.");
        return;
      }
      button.disabled = true;
      try {
        const { data: sessionData } = await db.auth.getSession();
        const { data, error } = await db.functions.invoke("migrate-employee-login", {
          body: { employee_id: button.dataset.id, username: normalized },
          headers: { Authorization: "Bearer " + sessionData.session.access_token }
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        toast("Логин " + normalized + " назначен. История отметок сохранена.");
        await loadManagerView();
      } catch (error) {
        toast(error.message || "Не удалось назначить логин.");
        button.disabled = false;
      }
    });
  });
  host.querySelectorAll(".employee-toggle").forEach(button => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        const { error } = await db.rpc("manager_set_employee_active", {
          p_employee_id: button.dataset.id,
          p_is_active: button.dataset.active !== "1"
        });
        if (error) throw error;
        toast(button.dataset.active === "1" ? "Сотрудник отключён." : "Сотрудник активирован.");
        await loadManagerView();
      } catch (error) {
        toast(error.message || "Не удалось изменить сотрудника.");
        button.disabled = false;
      }
    });
  });
}

function payrollMoney(value){return Number(value||0).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})+" ₽";}
function payrollMinutes(value){const n=Math.max(0,Math.round(value||0));return Math.floor(n/60)+" ч "+String(n%60).padStart(2,"0")+" мин";}
function setPayrollMonthDefaults(){
 const now=new Date(),first=new Date(now.getFullYear(),now.getMonth(),1),last=new Date(now.getFullYear(),now.getMonth()+1,0);
 $("payrollFrom").value=localDateInput(first);$("payrollTo").value=localDateInput(last);
}
async function calculatePayroll(){
 const from=$("payrollFrom").value,to=$("payrollTo").value;
 if(!from||!to||from>to)throw new Error("Проверьте даты расчётного периода.");
 $("payrollCalculateBtn").disabled=true;$("payrollCalculateBtn").textContent="Считаем…";
 try{
  const start=new Date(from+"T00:00:00"),end=new Date(to+"T00:00:00");end.setDate(end.getDate()+1);
  const fetchStart=new Date(start);fetchStart.setDate(fetchStart.getDate()-1);
  const [shiftsResult,eventsResult,statusResult,termsResult]=await Promise.all([
   db.from("employee_shifts").select("id,employee_id,shift_date,start_time,end_time,break_minutes").gte("shift_date",from).lte("shift_date",to),
   db.from("attendance_events").select("id,user_id,event_type,occurred_at").gte("occurred_at",fetchStart.toISOString()).lt("occurred_at",end.toISOString()).order("occurred_at",{ascending:true}),
   db.from("employee_day_statuses").select("employee_id,status,from_date,to_date").lte("from_date",to).gte("to_date",from),
   db.from("employee_pay_terms").select("employee_id,hourly_rate,lunch_paid,effective_from,effective_to").lte("effective_from",to).order("effective_from",{ascending:true})
  ]);
  for(const r of [shiftsResult,eventsResult,statusResult,termsResult])if(r.error)throw r.error;
  const shifts=shiftsResult.data||[],events=eventsResult.data||[],statuses=statusResult.data||[],terms=termsResult.data||[];
  const byDay=new Map(),key=(id,d)=>id+":"+d,mins=(x,y)=>Math.max(0,Math.round((y-x)/60000));
  for(const s of shifts){
   const k=key(s.employee_id,s.shift_date),st=new Date(s.shift_date+"T"+s.start_time),en=new Date(s.shift_date+"T"+s.end_time);
   if(!byDay.has(k))byDay.set(k,{id:s.employee_id,date:s.shift_date,plannedElapsed:0,break:0,starts:[],ends:[]});
   const x=byDay.get(k),duration=mins(st,en);x.plannedElapsed+=duration;x.break+=Math.min(Number(s.break_minutes??60),duration);x.starts.push(st);x.ends.push(en);
  }
  const evByUser=new Map();for(const e of events){if(!evByUser.has(e.user_id))evByUser.set(e.user_id,[]);evByUser.get(e.user_id).push(e);}
  for(const p of allEmployeeProfiles){
   let open=null;
   for(const e of evByUser.get(p.id)||[]){
    if(e.event_type==="check_in"){open=e;continue;}
    if(open){const st=new Date(open.occurred_at),en=new Date(e.occurred_at),d=localDateInput(st),k=key(p.id,d);
     if(st>=start&&st<end){if(!byDay.has(k))byDay.set(k,{id:p.id,date:d,plannedElapsed:0,break:0,starts:[],ends:[]});const x=byDay.get(k);x.fact=(x.fact||0)+mins(st,en);x.first=x.first&&x.first<st?x.first:st;x.last=x.last&&x.last>en?x.last:en;}
     open=null;
    }
   }
   if(open){const st=new Date(open.occurred_at),d=localDateInput(st),k=key(p.id,d);if(st>=start&&st<end){if(!byDay.has(k))byDay.set(k,{id:p.id,date:d,plannedElapsed:0,break:0,starts:[],ends:[]});const x=byDay.get(k);x.fact=(x.fact||0)+mins(st,new Date());x.open=true;x.first=x.first||st;}}
  }
  const rows=[];
  for(const x of byDay.values()){
   const status=statuses.find(s=>s.employee_id===x.id&&s.from_date<=x.date&&s.to_date>=x.date);
   const rate=terms.filter(t=>t.employee_id===x.id&&t.effective_from<=x.date&&(!t.effective_to||t.effective_to>=x.date)).sort((a,b)=>b.effective_from.localeCompare(a.effective_from))[0];
   const fact=x.fact||0,breakM=x.break||0,lunchPaid=!!rate?.lunch_paid;
   const paidMinutes=Math.max(0,fact-(lunchPaid?0:Math.min(breakM,fact)));
   const plannedPaid=Math.max(0,x.plannedElapsed-(lunchPaid?0:breakM));
   const ordinary=Math.min(paidMinutes,plannedPaid),overtime=Math.max(0,paidMinutes-plannedPaid);
   const unpaidStatus=!!status;
   const payable=unpaidStatus?0:(rate?paidMinutes:0);
   rows.push({...x,status,rate, fact,paidMinutes,plannedPaid,ordinary:unpaidStatus?0:ordinary,overtime:unpaidStatus?0:overtime,amount:unpaidStatus||!rate?0:payable/60*Number(rate.hourly_rate),missingRate:!rate});
  }
  rows.sort((a,b)=>a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
  payrollRows=rows;
  const totals=new Map(allEmployeeProfiles.map(p=>[p.id,{ordinary:0,overtime:0,amount:0,missing:0,open:false}]));
  for(const r of rows){const t=totals.get(r.id);if(!t)continue;t.ordinary+=r.ordinary;t.overtime+=r.overtime;t.amount+=r.amount;if(r.missingRate&&r.fact>0)t.missing++;t.open=t.open||!!r.open;}
  $("payrollSummary").innerHTML=allEmployeeProfiles.map(p=>{const t=totals.get(p.id);return '<div class="staff-row"><div><b>'+escapeHtml(p.full_name)+'</b><small>Обычные: '+payrollMinutes(t.ordinary)+' · Переработка: '+payrollMinutes(t.overtime)+(t.missing?' · Нет ставки за '+t.missing+' дн.':'')+(t.open?' · Есть открытая смена':'')+'</small></div><strong>'+payrollMoney(t.amount)+'</strong></div>';}).join("")||'<div class="empty">Нет сотрудников</div>';
  $("payrollDetails").innerHTML=rows.length?'<div class="payroll-table-wrap"><table class="timesheet payroll-table"><thead><tr><th>Дата</th><th>План оплач.</th><th>Факт</th><th>Обычные</th><th>Переработка</th><th>Ставка</th><th>Начислено</th><th>Статус</th></tr></thead><tbody>'+rows.map(r=>{const name=allEmployeeProfiles.find(p=>p.id===r.id)?.full_name||"—";const label=r.status?(r.status.status==="sick_leave"?"Больничный":"Отгул"):r.open?"Смена открыта":r.missingRate?"Нет ставки":r.plannedElapsed?"Смена":"Работы по графику нет";return '<tr><td data-label="Дата">'+formatDate(r.date+"T12:00:00")+'<br>'+escapeHtml(name)+'</td><td data-label="План оплач.">'+payrollMinutes(r.plannedPaid)+'</td><td data-label="Факт">'+payrollMinutes(r.fact)+(r.open?' · текущий':'')+'</td><td data-label="Обычные">'+payrollMinutes(r.ordinary)+'</td><td data-label="Переработка">'+payrollMinutes(r.overtime)+'</td><td data-label="Ставка">'+(r.rate?payrollMoney(r.rate.hourly_rate)+"/ч":"—")+'</td><td data-label="Начислено">'+payrollMoney(r.amount)+'</td><td data-label="Статус">'+label+'</td></tr>';}).join("")+'</tbody></table></div>':'<div class="empty">За этот период смен и отметок нет.</div>';
  toast("Расчёт зарплаты обновлён.");
 }finally{$("payrollCalculateBtn").disabled=false;$("payrollCalculateBtn").textContent="Рассчитать зарплату";}
}

function setupPayTermsEditor(){
  const select=$("payEmployee");
  if(!select)return;
  const previous=select.value;
  select.innerHTML=allEmployeeProfiles.map(p=>`<option value="${p.id}">${escapeHtml(p.full_name)}${p.is_active?"":" (отключён)"}</option>`).join("");
  if(previous&&allEmployeeProfiles.some(p=>p.id===previous))select.value=previous;
  if(!select.value&&allEmployeeProfiles.length)select.value=allEmployeeProfiles[0].id;
  renderPayTermsForEmployee();
}
function renderPayTermsForEmployee(){
  const id=$("payEmployee")?.value;
  const terms=employeePayTerms.filter(x=>x.employee_id===id).sort((a,b)=>b.effective_from.localeCompare(a.effective_from));
  const current=terms.find(x=>!x.effective_to)||terms[0];
  if(current){
    $("payHourlyRate").value=current.hourly_rate;
    $("payLunchPaid").checked=!!current.lunch_paid;
  }else{
    $("payHourlyRate").value="";
    $("payLunchPaid").checked=false;
  }
  $("payEffectiveFrom").value=localDateInput();
  $("payTermsHistory").innerHTML=terms.length?terms.map(t=>`<div class="absence-entry"><b>${Number(t.hourly_rate).toLocaleString("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2})} ₽/час</b><small>С ${formatDate(t.effective_from+"T12:00:00")}${t.effective_to?" по "+formatDate(t.effective_to+"T12:00:00"):" · действует сейчас"} · Обед: ${t.lunch_paid?"оплачивается":"не оплачивается"}</small></div>`).join(""):'<div class="hint">Ставка ещё не задана.</div>';
}
async function savePayTerms(){
  const employeeId=$("payEmployee").value;
  const rate=Number($("payHourlyRate").value);
  const effectiveFrom=$("payEffectiveFrom").value;
  if(!employeeId||!Number.isFinite(rate)||rate<0||!effectiveFrom)throw new Error("Укажите сотрудника, ставку и дату начала действия.");
  const button=$("savePayTermsBtn");button.disabled=true;
  try{
    const {error}=await db.rpc("manager_set_employee_pay_terms",{
      p_employee_id:employeeId,p_hourly_rate:rate,p_lunch_paid:$("payLunchPaid").checked,p_effective_from:effectiveFrom
    });
    if(error)throw error;
    const {data,error:loadError}=await db.from("employee_pay_terms").select("*").order("effective_from",{ascending:false});
    if(loadError)throw loadError;
    employeePayTerms=data||[];
    renderPayTermsForEmployee();
    toast("Условия оплаты сохранены.");
  }finally{button.disabled=false;}
}
async function createEmployee() {
  const fullName = $("newEmployeeName").value.trim();
  const username = $("newEmployeeUsername").value.trim().toLowerCase();
  const password = $("newEmployeePassword").value;
  if (!fullName || !/^[a-z0-9._-]{3,24}$/.test(username) || password.length < 8) {
    toast("Укажите ФИО, логин (3–24 символа: латинские буквы, цифры, точка, дефис или _) и пароль не короче 8 символов.");
    return;
  }
  const button = $("createEmployeeBtn");
  button.disabled = true;
  button.textContent = "Создаём…";
  try {
    const { data: sessionData } = await db.auth.getSession();
    const { data, error } = await db.functions.invoke("create-employee", {
      body: { full_name: fullName, username, password },
      headers: { Authorization: "Bearer " + sessionData.session.access_token }
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    $("newEmployeeName").value = "";
    $("newEmployeeUsername").value = "";
    $("newEmployeePassword").value = "";
    toast("Сотрудник добавлен.");
    await loadManagerView();
  } catch (error) {
    toast(error.message || "Не удалось создать сотрудника. Проверьте, что Edge Function опубликована.");
  } finally {
    button.disabled = false;
    button.textContent = "Добавить сотрудника";
  }
}
let xlsxLoadPromise = null;
function loadXlsx() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxLoadPromise) {
    xlsxLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
      script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error("Модуль Excel не загрузился."));
      script.onerror = () => reject(new Error("Не удалось загрузить модуль Excel. Проверьте интернет."));
      document.head.appendChild(script);
    }).catch(error => { xlsxLoadPromise = null; throw error; });
  }
  return xlsxLoadPromise;
}
async function exportExcel() {
  let XLSX;
  try { XLSX = await loadXlsx(); }
  catch (error) { return toast(error.message || "Не удалось загрузить модуль Excel."); }
  const names = new Map(reportProfiles.map(p => [p.id, p.full_name]));
  const attendanceRows = [["Сотрудник", "Событие", "Дата", "Время"]];
  managerEvents.forEach(e => attendanceRows.push([
    names.get(e.user_id) || e.user_id,
    eventLabel(e.event_type),
    formatDate(e.occurred_at),
    formatTime(e.occurred_at)
  ]));
  const summaryRows = [["Сотрудник", "Завершённых смен", "Отработано часов", "Статус"]];
  const fmt = mins => (mins / 60).toFixed(2).replace(".", ",");
  reportProfiles.forEach(p => {
    const t = reportTotals.get(p.id) || { minutes: 0, shifts: 0, open: false };
    summaryRows.push([p.full_name, t.shifts, fmt(t.minutes), t.open ? "Смена открыта" : "Закрыта"]);
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summaryRows), "Сводка");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(attendanceRows), "Отметки");
  XLSX.writeFile(wb, "Рабочее_время_" + $("reportFrom").value + "_" + $("reportTo").value + ".xlsx");
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[ch]);
}
async function openAccount(user) {
  currentUser = user;
  currentProfile = await loadProfile(user);
  if (currentProfile.role === "manager") {
    await loadManagerView();
  } else {
    await loadEmployeeView();
  }
  const action = new URLSearchParams(location.search).get("action");
  if (action === "check-in" || action === "check-out") {
    if (currentProfile.role !== "employee") {
      toast("NFC-отметки доступны только сотрудникам.");
    } else {
      await recordAttendance(action === "check-in" ? "check_in" : "check_out");
      history.replaceState({}, "", location.pathname);
    }
  }
}

let attendanceBusy = false;
async function recordAttendance(eventType) {
  if (attendanceBusy) return;
  attendanceBusy = true;
  try {
    const { data, error } = await db.rpc("record_attendance", {
      p_event_type: eventType
    });
    if (error) throw error;
    toast(eventType === "check_in" ? "Приход успешно записан." : "Уход успешно записан.");
    await loadEmployeeView();
  } catch (error) {
    toast(error.message || "Не удалось записать отметку.");
  } finally {
    attendanceBusy = false;
  }
}
$("loginBtn").addEventListener("click", async () => {
  const identifier = $("loginIdentifier").value.trim();
  const password = $("password").value;
  if (!identifier || !password) return toast("Введите логин или электронную почту и пароль.");
  const email = identifier.includes("@")
    ? identifier.toLowerCase()
    : identifier.toLowerCase() + "@employees.pfc.invalid";
  $("loginBtn").disabled = true;
  $("loginBtn").textContent = "Входим…";
  try {
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const savedSession = await db.auth.getSession();
    const storedAuth = window.localStorage.getItem("ckud-pfc-auth-v1");
    console.info("СКУД auth diagnostic after login", {
      sessionReturned: !!savedSession.data.session,
      storageEntryExists: !!storedAuth,
      storageEntryLength: storedAuth ? storedAuth.length : 0
    });
    await openAccount(data.user);
    toast(storedAuth ? "Вход выполнен. Сессия сохранена на устройстве." : "Вход выполнен, но хранилище не подтвердило сохранение сессии.");
  } catch (error) {
    toast(error.message || "Не удалось войти.");
  } finally {
    $("loginBtn").disabled = false;
    $("loginBtn").textContent = "Войти";
  }
});
async function logout() {
  await db.auth.signOut();
  currentUser = null;
  currentProfile = null;
  show("loginView");
}
$("logoutBtn").addEventListener("click", logout);
$("managerLogout").addEventListener("click", logout);
$("profileBtn").addEventListener("click", () => {
  if (currentProfile) toast(currentProfile.full_name + " · " + (currentProfile.role === "manager" ? "Руководитель" : "Сотрудник"));
});
async function setManagerPage(page) {
  const titles = { today: "Сегодня", timesheet: "Табель", schedule: "График смен", employees: "Сотрудники", corrections: "Корректировки", payroll: "Зарплата" };
  document.querySelectorAll("[data-manager-page]").forEach(panel => { panel.hidden = panel.dataset.managerPage !== page; });
document.querySelectorAll("[data-manager-page-link]").forEach(button => {
    const active = button.dataset.managerPageLink === page;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  $("managerPageTitle").textContent = titles[page] || "Панель";
  window.scrollTo({ top: 0, behavior: "smooth" });
  try {
    await ensureManagerPageData(page);
  } catch(error) {
    managerPageDataLoaded[page]=false;
    toast(error.message || "Не удалось загрузить раздел.");
  }
}
  document.querySelectorAll("[data-today-filter]").forEach(button => {
  button.addEventListener("click", () => {
    const filter = button.dataset.todayFilter;
    document.querySelectorAll("[data-today-filter]").forEach(item => item.classList.toggle("active", item === button));
    document.querySelectorAll("#staffList .today-staff-row").forEach(row => {
      const kind = row.dataset.todayKind;
      const visible = filter === "all" || (filter === "on" && kind === "on")
        || (filter === "missing" && ["missing","absent"].includes(kind))
        || (filter === "expected" && kind === "expected") || (filter === "done" && kind === "done")
        || (filter === "off" && ["off","sick","timeoff"].includes(kind));
      row.hidden = !visible;
    });
  });
});
document.querySelectorAll("[data-manager-page-link]").forEach(button => {
  button.addEventListener("click", () => setManagerPage(button.dataset.managerPageLink));
});
$("createEmployeeBtn").addEventListener("click", createEmployee);
$("payEmployee").addEventListener("change", renderPayTermsForEmployee);
$("payrollCalculateBtn").addEventListener("click",()=>calculatePayroll().catch(e=>toast(e.message)));
$("savePayTermsBtn").addEventListener("click",()=>savePayTerms().catch(e=>toast(e.message)));
$("scheduleEmployee").addEventListener("change", renderScheduleEditor);
$("saveDayStatusBtn").addEventListener("click",()=>saveDayStatus().catch(e=>toast(e.message)));
$("reportFrom").addEventListener("change",()=>loadReport().catch(e=>toast(e.message)));
$("reportTo").addEventListener("change",()=>loadReport().catch(e=>toast(e.message)));
$("manualShiftEmployee").addEventListener("change",()=>{});
$("saveManualShift").addEventListener("click",()=>saveManualShift().catch(e=>toast(e.message)));
$("deleteManualShift").addEventListener("click",()=>deleteManualShift().catch(e=>toast(e.message)));
$("cancelShiftEdit").addEventListener("click",resetManualShiftForm);
$("scheduleCalendar").addEventListener("click",event=>{
  const shiftButton=event.target.closest("[data-shift-id]");
  if(shiftButton){editManualShift(shiftButton.dataset.shiftId);return;}
  const day=event.target.closest("[data-calendar-date]");
  if(day)openManualShiftForm(day.dataset.calendarDate);
});
$("scheduleType").addEventListener("change",updatePatternFields);
$("savePatternBtn").addEventListener("click",()=>saveSchedulePattern().catch(e=>toast(e.message)));
$("generateScheduleBtn").addEventListener("click",()=>generateSchedule().catch(e=>toast(e.message)));
document.querySelectorAll("[data-calendar-days]").forEach(b=>b.addEventListener("click",()=>{
  calendarDays=Number(b.dataset.calendarDays);
  if(calendarDays===30)calendarStart=new Date(new Date().getFullYear(),new Date().getMonth(),1);
  else {const today=new Date();calendarStart=addDays(today,-((today.getDay()+6)%7));}
  refreshScheduleCalendar().catch(e=>toast(e.message));
}));
$("calendarPrev").addEventListener("click",()=>{calendarStart=calendarDays===30?new Date(calendarStart.getFullYear(),calendarStart.getMonth()-1,1):addDays(calendarStart,-calendarDays);refreshScheduleCalendar().catch(e=>toast(e.message));});
$("calendarNext").addEventListener("click",()=>{calendarStart=calendarDays===30?new Date(calendarStart.getFullYear(),calendarStart.getMonth()+1,1):addDays(calendarStart,calendarDays);refreshScheduleCalendar().catch(e=>toast(e.message));});
$("calendarToday").addEventListener("click",()=>{const today=new Date();calendarStart=calendarDays===30?new Date(today.getFullYear(),today.getMonth(),1):addDays(today,-((today.getDay()+6)%7));refreshScheduleCalendar().catch(e=>toast(e.message));});
document.querySelectorAll("[data-schedule-view]").forEach(button=>button.addEventListener("click",()=>{
 scheduleViewMode=button.dataset.scheduleView;
 document.querySelectorAll("[data-schedule-view]").forEach(b=>b.classList.toggle("active",b===button));
 $("scheduleCalendar").hidden=scheduleViewMode!=="calendar";
 $("scheduleCoverage").hidden=scheduleViewMode!=="coverage";
 renderScheduleCalendar();
 if(scheduleViewMode==="coverage")refreshScheduleCalendar().catch(e=>toast(e.message));
}));
$("correctionEmployee").addEventListener("change", () => { resetCorrectionForm(); loadCorrectionDay().catch(e => toast(e.message)); });
$("correctionDate").addEventListener("change", () => { resetCorrectionForm(); loadCorrectionDay().catch(e => toast(e.message)); });
$("correctionSaveBtn").addEventListener("click", () => saveAttendanceCorrection().catch(e => toast(e.message)));
$("correctionCancelBtn").addEventListener("click", resetCorrectionForm);
const legacySaveScheduleButton = $("saveScheduleBtn");
if (legacySaveScheduleButton) legacySaveScheduleButton.addEventListener("click", () => saveSchedule().catch(e => toast(e.message)));
$("exportXlsxBtn").addEventListener("click", exportExcel);
$("exportBtn").addEventListener("click", () => {
  const names = new Map(reportProfiles.map(p => [p.id, p.full_name]));
  const rows = [["Сотрудник", "Событие", "Дата", "Время"]];
  managerEvents.forEach(e => rows.push([
    names.get(e.user_id) || e.user_id,
    eventLabel(e.event_type),
    formatDate(e.occurred_at),
    formatTime(e.occurred_at)
  ]));
  const content = "\uFEFF" + rows.map(row =>
    row.map(v => '"' + String(v).replaceAll('"', '""') + '"').join(";")
  ).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  a.download = "attendance-" + $("reportFrom").value + "_to_" + $("reportTo").value + ".csv";
  a.click();
  URL.revokeObjectURL(a.href);
});
(async function init() {
  const hint = $("loginHint");
  if (hint) hint.textContent = "Проверка сохранённого входа… (версия диагностики 21)";
  try {
    const rawBefore = window.localStorage.getItem("ckud-pfc-auth-v1");
    if (hint) hint.textContent = "Хранилище: " + (rawBefore ? "данные найдены" : "данных нет") + ". Проверяем сессию…";
    let sessionCheckFinished = false;
    const sessionWatchdog = setTimeout(() => {
      if (!sessionCheckFinished && hint) hint.textContent = "Диагностика: Supabase не ответил на проверку сессии за 8 секунд.";
    }, 8000);
    const { data, error } = await db.auth.getSession();
    sessionCheckFinished = true;
    clearTimeout(sessionWatchdog);
    if (error) throw error;
    if (hint) hint.textContent = "Supabase ответил. Проверяем профиль…";
    if (data.session?.user) {
      if (hint) hint.textContent = "Сессия найдена. Загружаем профиль…";
      try {
        await openAccount(data.session.user);
      } catch (accountError) {
        console.error("Сессия восстановлена, но не удалось открыть профиль:", accountError);
        toast("Вход сохранён, но профиль не загрузился: " + (accountError.message || "ошибка доступа к данным"));
      }
    } else {
      show("loginView");
      const storedAuth = window.localStorage.getItem("ckud-pfc-auth-v1");
      if (hint) hint.textContent = storedAuth
        ? "Диагностика: данные авторизации есть, но Supabase не восстановил сессию."
        : "Диагностика: iPhone не сохранил данные авторизации. Версия 21.";
      console.info("СКУД auth diagnostic on startup", {
        sessionReturned: false,
        storageEntryExists: !!storedAuth,
        storageEntryLength: storedAuth ? storedAuth.length : 0
      });
      toast(storedAuth ? "Данные входа есть, но сессия не восстановилась." : "Сохранённая сессия на этом устройстве не найдена.");
    }
  } catch (error) {
    console.error("Не удалось восстановить сессию:", error);
    show("loginView");
    toast("Не удалось восстановить вход: " + (error.message || "ошибка хранилища"));
  }
})();
