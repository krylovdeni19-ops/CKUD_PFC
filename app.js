// Подключение Supabase. Publishable key предназначен для клиентского приложения.
// Безопасность данных обеспечивается RLS-политиками в базе.
const SUPABASE_URL = "https://lyuyylmejmukcdgnugdg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dvNiMzz9AnqZdYB8zWQ-Rw_g3VyG2Sy";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    // Сохраняем вход на этом устройстве после закрытия Safari/вкладки.
    persistSession: true,
    // Обновляем токен автоматически, пока пользователь пользуется системой.
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: window.localStorage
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
let calendarDays = 7;
let calendarStart = new Date();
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
  const { start, end } = localDayBounds();
  const { data, error } = await db
    .from("attendance_events")
    .select("id, event_type, occurred_at")
    .eq("user_id", currentUser.id)
    .order("occurred_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  const history = data || [];
  todayEvents = history.filter(e => e.occurred_at >= start && e.occurred_at < end);
  const last = history[0];
  const onShift = last?.event_type === "check_in";
  $("employeeName").textContent = currentProfile.full_name;
  $("statusPill").textContent = onShift ? "На смене" : "Не на смене";
  $("statusPill").classList.toggle("on", onShift);
  $("heroStatus").textContent = onShift ? "На работе" : "Не на работе";
  $("heroTime").textContent = onShift ? formatTime(last.occurred_at) : "—";
  $("heroCaption").textContent = onShift
    ? "Смена началась. Не забудьте отметить уход."
    : "Отметьтесь у входа, чтобы начать смену";
  const firstIn = [...todayEvents].reverse().find(e => e.event_type === "check_in");
  const lastOut = todayEvents.find(e => e.event_type === "check_out");
  $("arrivalTime").textContent = firstIn ? formatTime(firstIn.occurred_at) : "—:—";
  $("departureTime").textContent = lastOut ? formatTime(lastOut.occurred_at) : "—:—";
  $("historyList").innerHTML = history.length
    ? history.map(e => `<div class="history-row"><div><b>${eventLabel(e.event_type)}</b><small>${formatDate(e.occurred_at)}</small></div><strong>${formatTime(e.occurred_at)}</strong></div>`).join("")
    : '<div class="empty">Пока нет отметок</div>';
  show("employeeView");
}
async function loadManagerView() {
  const { start, end } = localDayBounds();
  const [profilesResult, eventsResult] = await Promise.all([
    db.from("profiles").select("id, full_name, role, is_active, username").eq("role", "employee").order("full_name"),
    db.from("attendance_events").select("id, user_id, event_type, occurred_at").gte("occurred_at", start).lt("occurred_at", end).order("occurred_at", { ascending: true })
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (eventsResult.error) throw eventsResult.error;
  allEmployeeProfiles = profilesResult.data || [];
  managerProfiles = allEmployeeProfiles.filter(p => p.is_active);
  await loadScheduleData();
  setScheduleDefaults();
  managerEvents = eventsResult.data || [];
  const latestByUser = new Map();
  for (const e of managerEvents) latestByUser.set(e.user_id, e);
  const working = managerProfiles.filter(p => latestByUser.get(p.id)?.event_type === "check_in").length;
  const finished = managerProfiles.filter(p => latestByUser.get(p.id)?.event_type === "check_out").length;
  const missing = managerProfiles.length - working - finished;
  $("todayLabel").textContent = new Intl.DateTimeFormat("ru-RU", {
    weekday: "long", day: "numeric", month: "long", year: "numeric"
  }).format(new Date());
  $("workingCount").textContent = working;
  $("missingCount").textContent = missing;
  $("finishedCount").textContent = finished;
  $("staffList").innerHTML = managerProfiles.length ? managerProfiles.map(p => {
    const last = latestByUser.get(p.id);
    const state = !last ? "Нет отметки" : last.event_type === "check_in" ? "На работе" : "Смена закрыта";
    const kind = state === "На работе" ? "on" : "";
    const detail = last ? (eventLabel(last.event_type) + " · " + formatTime(last.occurred_at)) : "Отметка отсутствует";
    return `<div class="staff-row"><div><b>${escapeHtml(p.full_name)}</b><small>${detail}</small></div><span class="staff-status ${kind}">${state}</span></div>`;
  }).join("") : '<div class="empty">Пока нет активных сотрудников</div>';
  const today = new Date();
  const dateValue = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
  $("reportFrom").value = dateValue(today);
  $("reportTo").value = dateValue(today);
  reportProfiles = allEmployeeProfiles;
  renderEmployeeAdmin();
  await loadReport();
  if (!$("correctionDate").value) $("correctionDate").value = localDateInput();
  await loadCorrectionDay();
  show("managerView");
  $("managerBottomNav").hidden = false;
  setManagerPage("today");
}

async function loadReport() {
  const fromValue = $("reportFrom").value;
  const toValue = $("reportTo").value;
  if (!fromValue || !toValue || fromValue > toValue) {
    toast("Проверьте даты отчёта.");
    return;
  }
  const startDate = new Date(fromValue + "T00:00:00");
  const endDate = new Date(toValue + "T00:00:00");
  endDate.setDate(endDate.getDate() + 1);
  const fetchStart = new Date(startDate);
  fetchStart.setDate(fetchStart.getDate() - 1);
  const { data, error } = await db.from("attendance_events")
    .select("id, user_id, event_type, occurred_at")
    .gte("occurred_at", fetchStart.toISOString()).lt("occurred_at", endDate.toISOString())
    .order("occurred_at", { ascending: true });
  if (error) throw error;

  reportEvents = data || [];
  managerEvents = reportEvents.filter(e => {
    const d = new Date(e.occurred_at);
    return d >= startDate && d < endDate;
  });
  const { data: scheduleData, error: scheduleError } = await db
    .from("employee_schedules")
    .select("employee_id, weekday, is_working, start_time, end_time, break_minutes");
  if (scheduleError) throw scheduleError;
  scheduleRows = scheduleData || [];
  const schedules = new Map(scheduleRows.map(s => [s.employee_id + ":" + s.weekday, s]));
  const totals = new Map(reportProfiles.map(p => [p.id, { minutes: 0, shifts: 0, late: 0, open: false, days: 0 }]));
  const dailyRows = [];
  const byUser = new Map();
  for (const e of reportEvents) {
    if (!byUser.has(e.user_id)) byUser.set(e.user_id, []);
    byUser.get(e.user_id).push(e);
  }
  const fmt = mins => Math.floor(mins / 60) + " ч " + String(mins % 60).padStart(2, "0") + " мин";
  for (const p of reportProfiles) {
    const events = byUser.get(p.id) || [];
    let openIn = null;
    const shiftsByDate = new Map();
    for (const e of events) {
      if (e.event_type === "check_in") {
        openIn = e;
      } else if (openIn) {
        const start = new Date(openIn.occurred_at);
        const finish = new Date(e.occurred_at);
        const dayKey = [start.getFullYear(), String(start.getMonth()+1).padStart(2,"0"), String(start.getDate()).padStart(2,"0")].join("-");
        if (start >= startDate && start < endDate) {
          const mins = Math.max(0, Math.round((finish - start) / 60000));
          const current = shiftsByDate.get(dayKey) || { minutes: 0, firstIn: start, shifts: 0, open: false };
          current.minutes += mins;
          current.shifts += 1;
          shiftsByDate.set(dayKey, current);
          const total = totals.get(p.id);
        }
        openIn = null;
      }
    }
    if (openIn) {
      const start = new Date(openIn.occurred_at);
      if (start >= startDate && start < endDate) {
        const dayKey = [start.getFullYear(), String(start.getMonth()+1).padStart(2,"0"), String(start.getDate()).padStart(2,"0")].join("-");
        const mins = Math.max(0, Math.round((new Date() - start) / 60000));
        shiftsByDate.set(dayKey, { minutes: mins, firstIn: start, shifts: 0, open: true });
        totals.get(p.id).open = true;
      }
    }
    for (const [dayKey, day] of shiftsByDate) {
      const weekday = new Date(dayKey + "T12:00:00").getDay();
      const plan = schedules.get(p.id + ":" + weekday);
      // Перерыв вычитается один раз за день из фактически отмеченного времени.
      const breakDeduction = plan?.is_working ? Math.min(Number(plan.break_minutes || 0), day.minutes) : 0;
      day.minutes = Math.max(0, day.minutes - breakDeduction);
      totals.get(p.id).minutes += day.minutes;
      totals.get(p.id).days += 1;
      let late = 0;
      if (plan?.is_working && plan.start_time) {
        const [h, m] = plan.start_time.split(":").map(Number);
        const planned = new Date(dayKey + "T00:00:00");
        planned.setHours(h, m, 0, 0);
        late = Math.max(0, Math.round((day.firstIn - planned) / 60000));
        totals.get(p.id).late += late;
      }
      dailyRows.push({ name: p.full_name, date: dayKey, minutes: day.minutes, shifts: day.shifts, late, open: day.open });
    }
  }
  reportTotals = totals;
  $("reportSummary").textContent = fromValue === toValue ? "За " + fromValue : "За период " + fromValue + " — " + toValue;
  $("reportList").innerHTML = reportProfiles.length ? reportProfiles.map(p => {
    const t = totals.get(p.id);
    return `<div class="staff-row"><div><b>${escapeHtml(p.full_name)}</b><small>${t.shifts} завершённых смен · опоздание ${t.late} мин</small></div><span class="staff-status">${fmt(t.minutes)}${t.open ? " · смена открыта" : ""}</span></div>`;
  }).join("") : '<div class="empty">Нет сотрудников</div>';
  const rows = dailyRows.sort((a,b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  $("timesheetTable").innerHTML = rows.length ? `
    <table class="timesheet">
      <thead><tr><th>Дата</th><th>Сотрудник</th><th>Часы</th><th>Опозд.</th><th>Статус</th></tr></thead>
      <tbody>${rows.map(r => `<tr><td>${formatDate(r.date + "T12:00:00")}</td><td>${escapeHtml(r.name)}</td><td>${fmt(r.minutes)}</td><td>${r.late ? r.late + " мин" : "—"}</td><td>${r.open ? "Открыта" : "Закрыта"}</td></tr>`).join("")}</tbody>
    </table>` : '<div class="empty">За выбранный период отметок нет</div>';
  renderScheduleEditor();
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
  $("patternStart").value=pattern.default_start_time?.slice(0,5)||"09:00";
  $("patternEnd").value=pattern.default_end_time?.slice(0,5)||"18:00";
  $("patternBreak").value=pattern.default_break_minutes??0;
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
  $("manualShiftStart").value="09:00";
  $("manualShiftEnd").value="18:00";
  $("manualShiftBreak").value="0";
  $("manualShiftNote").value="";
}
function openManualShiftForm(dateValue){
  if(dateValue)$("manualShiftDate").value=dateValue;
  $("manualShiftId").value="";
  $("manualShiftHeading").textContent="Добавить смену";
  $("saveManualShift").textContent="Добавить смену";
  $("deleteManualShift").hidden=true;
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
  const host=$("scheduleCalendar");if(!host)return;
  const range=calendarRange();
  const total=calendarDays===30?42:calendarDays;
  const days=Array.from({length:total},(_,i)=>addDays(range.from,i));
  const active=allEmployeeProfiles.filter(p=>p.is_active);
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
async function refreshScheduleCalendar(){
  const range=calendarRange(),from=localDateInput(range.from),to=localDateInput(range.to);
  const {data,error}=await db.from("employee_shifts").select("id,employee_id,shift_date,start_time,end_time,break_minutes,note,shift_source").gte("shift_date",from).lte("shift_date",to).order("shift_date");
  if(error)throw error;calendarShifts=data||[];renderScheduleCalendar();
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
  await loadCorrectionAudit();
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
    setManagerPage("corrections");
  } finally {
    button.disabled = false;
  }
}

function renderEmployeeAdmin() {
  const host = $("employeeAdminList");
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
function exportExcel() {
  if (!window.XLSX) return toast("Не удалось загрузить модуль Excel. Проверьте интернет и обновите страницу.");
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
    await openAccount(data.user);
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
function setManagerPage(page) {
  const titles = { today: "Сегодня", timesheet: "Табель", schedule: "График смен", employees: "Сотрудники", corrections: "Корректировки" };
  document.querySelectorAll("[data-manager-page]").forEach(panel => {
    panel.hidden = panel.dataset.managerPage !== page;
  });
  document.querySelectorAll("[data-manager-page-link]").forEach(button => {
    const active = button.dataset.managerPageLink === page;
    button.classList.toggle("active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  $("managerPageTitle").textContent = titles[page] || "Панель";
  window.scrollTo({ top: 0, behavior: "smooth" });
}
document.querySelectorAll("[data-manager-page-link]").forEach(button => {
  button.addEventListener("click", () => setManagerPage(button.dataset.managerPageLink));
});
$("createEmployeeBtn").addEventListener("click", createEmployee);
$("scheduleEmployee").addEventListener("change", renderScheduleEditor);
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
$("correctionEmployee").addEventListener("change", () => { resetCorrectionForm(); loadCorrectionDay().catch(e => toast(e.message)); });
$("correctionDate").addEventListener("change", () => { resetCorrectionForm(); loadCorrectionDay().catch(e => toast(e.message)); });
$("correctionSaveBtn").addEventListener("click", () => saveAttendanceCorrection().catch(e => toast(e.message)));
$("correctionCancelBtn").addEventListener("click", resetCorrectionForm);
$("saveScheduleBtn").addEventListener("click", () => saveSchedule().catch(e => toast(e.message)));
$("exportXlsxBtn").addEventListener("click", exportExcel);
$("reportFrom").addEventListener("change", () => loadReport().catch(e => toast(e.message)));
$("reportTo").addEventListener("change", () => loadReport().catch(e => toast(e.message)));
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
  try {
    const { data, error } = await db.auth.getSession();
    if (error) throw error;
    if (data.session?.user) await openAccount(data.session.user);
  } catch (error) {
    toast("Ошибка подключения: " + (error.message || "проверьте настройки проекта"));
  }
})();
