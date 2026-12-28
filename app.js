if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

const SUPABASE_URL = "https://lyuyylmejmukcdgnugdg.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_dvNiMzz9AnqZdYB8zWQ-Rw_g3VyG2Sy";
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, storage: window.localStorage, storageKey: "ckud-pfc-auth-v1", autoRefreshToken: true, detectSessionInUrl: false }
});
const $ = id => document.getElementById(id);
let currentUser = null;
let currentProfile = null;
let refreshTimer = null;
let attendanceBusy = false;
let pullStartY = 0;
let pullAllowed = false;
let selectedEmployeeForActions = null;
let activeTimesheetProfile = null;
let activeTimesheetMonth = null;
let editingManualShiftId = null;
let scheduleCalendarDate = new Date();
let employeeCalendarDate = new Date();
let employeeCalendarEntries = [];
let employeeCalendarActual = new Map();
let scheduleCalendarMode = "month";
let scheduleCalendarEntries = [];
let editingScheduleEntryId = null;
let selectedScheduleDate = null;

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => node.classList.remove("show"), 3200);
}
function showView(view) {
  ["loginView", "managerView", "employeeView"].forEach(id => $(id).hidden = id !== view);
  $("logoutBtn").hidden = view === "loginView";
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
}
function dayBounds() {
  const start = new Date();
  start.setHours(0,0,0,0);
  const end = new Date(start);
  end.setDate(end.getDate()+1);
  return { start: start.toISOString(), end: end.toISOString() };
}
function formatTime(value) {
  return new Intl.DateTimeFormat("ru-RU", {hour:"2-digit",minute:"2-digit"}).format(new Date(value));
}
function formatLongDate(date = new Date()) {
  return new Intl.DateTimeFormat("ru-RU", {weekday:"long",day:"numeric",month:"long",year:"numeric"}).format(date);
}
function setSection(sectionId) {
  ["todaySection","timesheetSection","staffSection","scheduleCalendarSection"].forEach(id => $(id).hidden = id !== sectionId);
  document.querySelectorAll(".section-tab").forEach(button => button.classList.toggle("active", button.dataset.section === sectionId));
}
async function loadProfile(user) {
  const {data,error} = await db.from("profiles").select("id,full_name,role,is_active,username").eq("id",user.id).single();
  if (error) throw error;
  if (!data.is_active) throw new Error("Учётная запись отключена. Обратитесь к руководителю.");
  if (!["manager","employee"].includes(data.role)) throw new Error("Для этой учётной записи не назначена роль.");
  return data;
}
async function openAccount(user) {
  currentUser = user;
  currentProfile = await loadProfile(user);
  if (currentProfile.role === "manager") {
    showView("managerView");
    $("managerGreeting").textContent = currentProfile.full_name || "Контроль отметок сотрудников";
    await refreshManager();
    setSection("todaySection");
    startAutoRefresh();
  } else {
    showView("employeeView");
    await refreshEmployee();
    await loadEmployeeCalendar();
    startAutoRefresh();
  }
  await handleNfcAction();
}
async function refreshManager() {
  const {start,end} = dayBounds();
  const now = new Date();
  const monthStart = new Date(now.getFullYear(),now.getMonth(),1).toISOString();
  const [profilesResult,eventsResult,monthEventsResult,scheduleResult] = await Promise.all([
    db.from("profiles").select("id,full_name,is_active,username,hourly_rate").eq("role","employee").order("full_name"),
    db.from("attendance_events").select("id,user_id,event_type,occurred_at").gte("occurred_at",start).lt("occurred_at",end).order("occurred_at",{ascending:true}),
    db.from("attendance_events").select("id,user_id,event_type,occurred_at").gte("occurred_at",monthStart).lte("occurred_at",now.toISOString()).order("occurred_at",{ascending:true}),
    db.from("pfc_employee_schedule_settings").select("employee_id,pattern_type,config").eq("is_active",true)
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (eventsResult.error) throw eventsResult.error;
  if (monthEventsResult.error) throw monthEventsResult.error;
  if (scheduleResult.error) throw scheduleResult.error;
  const profiles = profilesResult.data || [];
  const active = profiles.filter(p => p.is_active);
  const monthByEmployee = new Map();
  (monthEventsResult.data || []).forEach(event => {
    if (!monthByEmployee.has(event.user_id)) monthByEmployee.set(event.user_id,[]);
    monthByEmployee.get(event.user_id).push(event);
  });
  const monthStats = new Map();
  monthByEmployee.forEach((list,id) => {
    let openAt = null, milliseconds = 0;
    const days = new Set();
    list.forEach(event => {
      if (event.event_type === "check_in") {
        days.add(localDateKey(event.occurred_at));
        if (openAt === null) openAt = new Date(event.occurred_at).getTime();
      } else if (event.event_type === "check_out" && openAt !== null) {
        milliseconds += Math.max(0,new Date(event.occurred_at).getTime()-openAt);
        openAt = null;
      }
    });
    if (openAt !== null) milliseconds += Math.max(0,Date.now()-openAt);
    monthStats.set(id,{days:days.size,milliseconds});
  });
  const scheduleByEmployee = new Map((scheduleResult.data || []).map(item => [item.employee_id,item]));
  const scheduleLabels = {five_two:"5/2",rotation:"Сменный",weekly_custom:"По дням недели",individual:"Индивидуальный",free_norm:"Свободный · с нормой",free_unlimited:"Свободный · без нормы"};
  const byEmployee = new Map();
  (eventsResult.data || []).forEach(event => {
    if (!byEmployee.has(event.user_id)) byEmployee.set(event.user_id,[]);
    byEmployee.get(event.user_id).push(event);
  });
  const rows = active.map(profile => {
    const list = byEmployee.get(profile.id) || [];
    let open = false, firstArrival = null, lastArrival = null, lastDeparture = null, anomaly = false;
    list.forEach(event => {
      if (event.event_type === "check_in") {
        if (open) anomaly = true;
        open = true;
        lastArrival = event;
        if (!firstArrival) firstArrival = event;
      } else if (event.event_type === "check_out") {
        if (!open) anomaly = true;
        else {
          open = false;
          lastDeparture = event;
        }
      }
    });
    const status = anomaly ? "anomaly" : open ? "working" : (list.length ? "finished" : "missing");
    return {profile,open,firstArrival,lastArrival,lastDeparture,status};
  });
  const working = rows.filter(row => row.open).length;
  $("todayDate").textContent = formatLongDate();
  $("todayShortDate").textContent = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"short"}).format(new Date());
  $("workingCount").textContent = String(working);
  $("todayCount").textContent = rows.length + " " + plural(rows.length,["сотрудник","сотрудника","сотрудников"]);
  $("summarySubtext").textContent = "На сегодня добавлено " + rows.length + " сотрудников";
  $("countWorking").textContent = String(rows.filter(row => row.status === "working").length);
  $("countFinished").textContent = String(rows.filter(row => row.status === "finished").length);
  $("countMissing").textContent = String(rows.filter(row => row.status === "missing").length);
  $("countAnomaly").textContent = String(rows.filter(row => row.status === "anomaly").length);
  $("staffTodayList").innerHTML = rows.length ? rows.map(row => {
    const statusText = row.status === "anomaly" ? "Проверить отметки" : row.open ? "На работе · смена открыта" : row.status === "finished" ? "Смена закрыта" : "Нет отметок";
    const arrival = row.lastArrival ? formatTime(row.lastArrival.occurred_at) : "—:—";
    const departure = row.open ? "—:—" : row.lastDeparture ? formatTime(row.lastDeparture.occurred_at) : "—:—";
    const shiftDuration = row.open && row.lastArrival ? `<div class="staff-shift-duration">На смене: <b>${formatDuration(Date.now() - new Date(row.lastArrival.occurred_at).getTime())}</b></div>` : "";
    return `<article class="staff-card ${row.status}">
      <div class="staff-card-top"><div class="staff-name">${escapeHtml(row.profile.full_name)}</div><span class="staff-status ${row.status}">${statusText}</span></div>
      <div class="staff-times">
        <div class="staff-time"><span>Приход</span><b class="${row.lastArrival ? "" : "empty-time"}">${arrival}</b></div>
        <div class="staff-time"><span>Уход</span><b class="${row.lastDeparture && !row.open ? "" : "empty-time"}">${departure}</b></div>
      </div>
      ${shiftDuration}
    </article>`;
  }).join("") : '<div class="empty-state">Сотрудников пока нет.<br>Добавьте первого сотрудника во вкладке «Сотрудники».</div>';
  $("updatedAt").textContent = "Обновлено в " + formatTime(new Date());
  setLastUpdated();
  $("staffTotal").textContent = profiles.length + " " + plural(profiles.length,["сотрудник","сотрудника","сотрудников"]);
  $("staffAdminList").innerHTML = profiles.length ? profiles.map(profile => {
    const stats = monthStats.get(profile.id) || {days:0,milliseconds:0};
    const schedule = scheduleByEmployee.get(profile.id);
    const scheduleLabel = scheduleLabels[schedule?.pattern_type] || "График не задан";
    const monthHours = (stats.milliseconds/3600000).toLocaleString("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1});
    return `
    <div class="admin-staff-row">
      <div class="admin-staff-info">
        <b>${escapeHtml(profile.full_name)}</b>
        <small>${profile.is_active ? "Активен" : "Отключён"} · ${profile.username ? "Логин: " + escapeHtml(profile.username) : "Логин не указан"}</small>
        <div class="admin-staff-meta"><span>${escapeHtml(scheduleLabel)}</span><span>${stats.days} ${plural(stats.days,["смена","смены","смен"])}</span><span>${monthHours} ч за месяц</span></div>
        <small class="rate-line">Ставка: ${Number(profile.hourly_rate || 0).toLocaleString("ru-RU")} ₽/час</small>
      </div>
      <button class="secondary-button employee-manage" data-id="${profile.id}" type="button">Управление <span aria-hidden="true">›</span></button>
    </div>`;
  }).join("") : '<div class="empty-state">Список сотрудников пуст.</div>';
  document.querySelectorAll(".employee-manage").forEach(button => button.addEventListener("click", () => {
    selectedEmployeeForActions = profiles.find(item => item.id === button.dataset.id) || null;
    if (!selectedEmployeeForActions) return;
    $("employeeActionsName").textContent = selectedEmployeeForActions.full_name;
    $("employeeActionsStatus").textContent = selectedEmployeeForActions.is_active ? "Активен" : "Отключён";
    $("employeeToggleAction").textContent = selectedEmployeeForActions.is_active ? "Отключить сотрудника" : "Вернуть сотрудника";
    $("employeeActionsModal").hidden = false;
  }));
}
function formatRubles(value) {
  return Math.round(value || 0).toLocaleString("ru-RU") + " ₽";
}
function monthRange(value) {
  const [year,month] = value.split("-").map(Number);
  const start = new Date(year,month-1,1);
  const end = new Date(year,month,1);
  const queryStart = new Date(start);
  queryStart.setDate(queryStart.getDate()-7);
  return {start,end,queryStart};
}
async function refreshTimesheet() {
  const picker = $("timesheetMonth");
  if (!picker) return;
  if (!picker.value) {
    const now = new Date();
    picker.value = now.getFullYear()+"-"+String(now.getMonth()+1).padStart(2,"0");
  }
  const {start,end,queryStart} = monthRange(picker.value);
  const monthEnd = end.getTime();
  const monthStart = start.getTime();
  const fromKey = picker.value+"-01";
  const toDate = new Date(end.getTime()-86400000);
  const toKey = toDate.getFullYear()+"-"+String(toDate.getMonth()+1).padStart(2,"0")+"-"+String(toDate.getDate()).padStart(2,"0");
  $("timesheetList").innerHTML = '<div class="loading-state">Формируем табель…</div>';
  if (currentProfile?.role === "manager") {
    const generated = await db.rpc("pfc_generate_schedule",{p_from:fromKey,p_to:toKey});
    if (generated.error) throw generated.error;
  }
  const [profilesResult,scheduleResult] = await Promise.all([
    db.from("profiles").select("id,full_name,is_active,hourly_rate").eq("role","employee").order("full_name"),
    db.from("pfc_schedule_entries").select("employee_id,work_date,status,planned_hours").gte("work_date",fromKey).lte("work_date",toKey).order("work_date")
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (scheduleResult.error) throw scheduleResult.error;
  const profiles = profilesResult.data || [];
  const plannedByEmployee = new Map();
  (scheduleResult.data || []).forEach(entry => {
    if (!plannedByEmployee.has(entry.employee_id)) plannedByEmployee.set(entry.employee_id,{hours:0,days:0,flexible:0});
    const plan = plannedByEmployee.get(entry.employee_id);
    if (["work","extra_work"].includes(entry.status) && Number.isFinite(Number(entry.planned_hours))) {
      plan.hours += Number(entry.planned_hours);
      plan.days++;
    } else if (entry.status === "free_visit") {
      plan.flexible++;
    }
  });
  const allEvents = [];
  let offset = 0;
  while (true) {
    const {data,error} = await db.from("attendance_events")
      .select("id,user_id,event_type,occurred_at")
      .gte("occurred_at",queryStart.toISOString())
      .lt("occurred_at",end.toISOString())
      .order("occurred_at",{ascending:true})
      .range(offset,offset+999);
    if (error) throw error;
    const batch = data || [];
    allEvents.push(...batch);
    if (batch.length < 1000) break;
    offset += 1000;
  }
  const byEmployee = new Map();
  allEvents.forEach(event => {
    if (!byEmployee.has(event.user_id)) byEmployee.set(event.user_id,[]);
    byEmployee.get(event.user_id).push(event);
  });
  const now = Date.now();
  const rows = profiles.map(profile => {
    const events = byEmployee.get(profile.id) || [];
    let open = null, workedMs = 0, anomalies = 0;
    const shiftDays = new Set();
    const markedDays = new Set();
    events.forEach(event => {
      const timestamp = new Date(event.occurred_at).getTime();
      if (event.event_type === "check_in") {
        if (open) anomalies++;
        open = event;
        if (timestamp >= monthStart && timestamp < monthEnd) {
          shiftDays.add(localDateKey(event.occurred_at));
          markedDays.add(localDateKey(event.occurred_at));
        }
      } else if (event.event_type === "check_out") {
        if (!open) {
          if (timestamp >= monthStart) anomalies++;
          return;
        }
        const from = new Date(open.occurred_at).getTime();
        const to = timestamp;
        const overlap = Math.max(0,Math.min(to,monthEnd)-Math.max(from,monthStart));
        workedMs += overlap;
        if (timestamp >= monthStart && timestamp < monthEnd) markedDays.add(localDateKey(event.occurred_at));
        open = null;
      }
    });
    const openShift = Boolean(open);
    if (open) {
      const from = new Date(open.occurred_at).getTime();
      workedMs += Math.max(0,Math.min(now,monthEnd)-Math.max(from,monthStart));
      if (from >= monthStart && from < monthEnd) {
        shiftDays.add(localDateKey(open.occurred_at));
        markedDays.add(localDateKey(open.occurred_at));
      }
    }
    const hours = workedMs/3600000;
    const shifts = shiftDays.size;
    const rate = Number(profile.hourly_rate || 0);
    const plan = plannedByEmployee.get(profile.id) || {hours:0,days:0,flexible:0};
    const difference = hours-plan.hours;
    return {profile,hours,shifts,anomalies,markedDays:markedDays.size,rate,pay:hours*rate,openShift,plannedHours:plan.hours,plannedDays:plan.days,flexibleDays:plan.flexible,difference};
  });
  const totalMs = rows.reduce((sum,row)=>sum+row.hours*3600000,0);
  $("timesheetTotalHours").textContent = (totalMs/3600000).toLocaleString("ru-RU",{maximumFractionDigits:1})+" ч";
  $("timesheetTotalShifts").textContent = String(rows.reduce((sum,row)=>sum+row.shifts,0));
  $("timesheetTotalPay").textContent = formatRubles(rows.reduce((sum,row)=>sum+row.pay,0));
  $("timesheetSubtitle").textContent = new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric"}).format(start);
  $("timesheetList").innerHTML = rows.length ? rows.map(row => {
    const status = row.openShift ? '<span class="timesheet-badge open">Смена открыта</span>' : row.anomalies ? '<span class="timesheet-badge warning">Есть нарушения: '+row.anomalies+'</span>' : '<span class="timesheet-badge">Без ошибок</span>';
    return '<button type="button" class="timesheet-employee-card'+(row.openShift?' is-open':'')+'" data-timesheet-employee="'+escapeHtml(row.profile.id)+'">'+
      '<span class="timesheet-employee-top"><span><b>'+escapeHtml(row.profile.full_name)+'</b><small>'+(row.profile.is_active?'Активен':'Отключён')+' · '+formatRubles(row.rate)+'/час</small></span>'+status+'</span>'+
      '<span class="timesheet-metrics"><span><span>Факт</span><b>'+row.hours.toLocaleString("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1})+' ч</b></span><span><span>По графику</span><b>'+row.plannedHours.toLocaleString("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1})+' ч</b></span><span><span>Смены</span><b>'+row.shifts+'</b></span></span>'+
      '<span class="timesheet-plan-difference'+(Math.abs(row.difference)<0.05?' neutral':row.difference>0?' positive':' negative')+'"><span>Разница с графиком</span><b>'+(row.difference>0?'+':'')+row.difference.toLocaleString("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1})+' ч</b>'+(row.flexibleDays?' <small>Гибких дней: '+row.flexibleDays+'</small>':'')+'</span>'+
      '<span class="timesheet-pay"><span>Предварительное начисление</span><b>'+formatRubles(row.pay)+'</b></span>'+
      '<span class="timesheet-card-hint">Нажмите, чтобы посмотреть смены и часы <b>›</b></span>'+
    '</button>';
  }).join("") : '<div class="empty-state">Сотрудников пока нет.</div>';
  $("timesheetUpdated").textContent = "Обновлено в "+formatTime(new Date());
}

async function exportTimesheetExcel() {
  if (currentProfile?.role !== "manager") {
    toast("Экспорт доступен руководителю.");
    return;
  }
  if (!window.XLSX) {
    toast("Модуль Excel не загрузился. Обновите страницу.");
    return;
  }

  const monthValue = $("timesheetMonth").value;
  if (!monthValue) {
    toast("Сначала выберите месяц.");
    return;
  }

  const button = $("exportTimesheetBtn");
  button.disabled = true;
  button.textContent = "Формируем Excel…";

  try {
    const {start,end,queryStart} = monthRange(monthValue);
    const fromKey = monthValue + "-01";
    const lastDay = new Date(end.getTime() - 86400000);
    const toKey = lastDay.getFullYear() + "-" +
      String(lastDay.getMonth()+1).padStart(2,"0") + "-" +
      String(lastDay.getDate()).padStart(2,"0");

    const [profilesResult, scheduleResult] = await Promise.all([
      db.from("profiles")
        .select("id,full_name,is_active,hourly_rate")
        .eq("role","employee")
        .order("full_name"),
      db.from("pfc_schedule_entries")
        .select("employee_id,work_date,status,planned_start,planned_end,break_minutes,planned_hours,note")
        .gte("work_date",fromKey)
        .lte("work_date",toKey)
        .order("work_date")
    ]);
    if (profilesResult.error) throw profilesResult.error;
    if (scheduleResult.error) throw scheduleResult.error;

    const profiles = profilesResult.data || [];
    const profileMap = new Map(profiles.map(p => [p.id,p]));
    const schedules = scheduleResult.data || [];
    const allEvents = [];
    let offset = 0;
    while (true) {
      const {data,error} = await db.from("attendance_events")
        .select("id,user_id,event_type,occurred_at,source,note,manual_shift_id,latitude,longitude,accuracy_m,distance_m,geofence_verified")
        .gte("occurred_at",queryStart.toISOString())
        .lt("occurred_at",end.toISOString())
        .order("occurred_at",{ascending:true})
        .range(offset,offset+999);
      if (error) throw error;
      const batch = data || [];
      allEvents.push(...batch);
      if (batch.length < 1000) break;
      offset += 1000;
    }

    const eventsByEmployee = new Map();
    allEvents.forEach(event => {
      if (!eventsByEmployee.has(event.user_id)) eventsByEmployee.set(event.user_id,[]);
      eventsByEmployee.get(event.user_id).push(event);
    });

    const monthStart = start.getTime();
    const monthEnd = end.getTime();
    const now = Date.now();
    const detailRows = [];
    const employeeStats = new Map();

    profiles.forEach(profile => employeeStats.set(profile.id,{
      name:profile.full_name || "Без имени",
      plannedHours:0,
      actualHours:0,
      shifts:0,
      lateMinutes:0,
      earlyMinutes:0,
      anomalies:0,
      pay:0
    }));

    const scheduleByEmployeeDate = new Map();
    schedules.forEach(item => {
      const key = item.employee_id + "|" + item.work_date;
      if (!scheduleByEmployeeDate.has(key)) scheduleByEmployeeDate.set(key,[]);
      scheduleByEmployeeDate.get(key).push(item);
      const stats = employeeStats.get(item.employee_id);
      if (stats && ["work","extra_work"].includes(item.status)) {
        stats.plannedHours += Number(item.planned_hours || 0);
      }
    });

    const pushShift = (profileId, shift, orphan=false) => {
      const profile = profileMap.get(profileId);
      if (!profile) return;
      const from = shift.arrival ? new Date(shift.arrival).getTime() : null;
      const to = shift.departure ? new Date(shift.departure).getTime() : (shift.open ? now : null);
      const overlap = from !== null && to !== null
        ? Math.max(0,Math.min(to,monthEnd)-Math.max(from,monthStart))
        : 0;
      const dateKey = shift.date || (shift.departure ? localDateKey(shift.departure) : "");
      if (!orphan && overlap <= 0) return;

      const plans = scheduleByEmployeeDate.get(profileId + "|" + dateKey) || [];
      const plan = plans.find(p => ["work","extra_work"].includes(p.status)) || null;
      const actualStart = shift.arrival ? new Date(shift.arrival) : null;
      const actualEnd = shift.departure ? new Date(shift.departure) : null;
      let late = 0, early = 0;
      if (plan && actualStart && plan.planned_start) {
        const planned = new Date(dateKey + "T" + String(plan.planned_start).slice(0,5) + ":00");
        late = Math.max(0,Math.round((actualStart.getTime()-planned.getTime())/60000));
      }
      if (plan && actualEnd && plan.planned_end) {
        const planned = new Date(dateKey + "T" + String(plan.planned_end).slice(0,5) + ":00");
        early = Math.max(0,Math.round((planned.getTime()-actualEnd.getTime())/60000));
      }

      const hours = overlap/3600000;
      const stats = employeeStats.get(profileId);
      if (stats) {
        stats.actualHours += hours;
        if (!orphan) stats.shifts++;
        stats.lateMinutes += late;
        stats.earlyMinutes += early;
        if (orphan || shift.unclosed) stats.anomalies++;
        stats.pay += hours * Number(profile.hourly_rate || 0);
      }

      detailRows.push({
        "Сотрудник":profile.full_name || "Без имени",
        "Дата":dateKey,
        "План":plan ? (plan.planned_start ? String(plan.planned_start).slice(0,5)+"–"+String(plan.planned_end || "").slice(0,5) : plan.status) : "Нет записи",
        "Статус плана":plan?.status || "—",
        "Приход":actualStart ? formatTime(shift.arrival) : "—",
        "Уход":actualEnd ? formatTime(shift.departure) : (shift.open ? "Смена открыта" : "—"),
        "Фактически, ч":Number(hours.toFixed(2)),
        "Опоздание, мин":late,
        "Ранний уход, мин":early,
        "Источник":shift.source || "—",
        "Геопроверка":shift.arrivalEvent?.geofence_verified === true ? "Подтверждена" : shift.arrivalEvent?.geofence_verified === false ? "Не пройдена" : "Нет данных",
        "Точность GPS, м":shift.arrivalEvent?.accuracy_m ?? "",
        "Расстояние до ПФЦ, м":shift.arrivalEvent?.distance_m ?? "",
        "Широта":shift.arrivalEvent?.latitude ?? "",
        "Долгота":shift.arrivalEvent?.longitude ?? "",
        "Примечание":shift.note || shift.arrivalEvent?.note || "",
        "Аномалия":orphan ? "Уход без прихода" : shift.unclosed ? "Нет закрытия смены" : ""
      });
    };

    profiles.forEach(profile => {
      const events = eventsByEmployee.get(profile.id) || [];
      let open = null;
      events.forEach(event => {
        if (event.event_type === "check_in") {
          if (open) {
            open.unclosed = true;
            pushShift(profile.id,open);
          }
          open = {
            date:localDateKey(event.occurred_at),
            arrival:event.occurred_at,
            departure:null,
            source:event.source,
            note:event.note,
            arrivalEvent:event,
            open:true
          };
        } else if (event.event_type === "check_out") {
          if (open) {
            open.departure = event.occurred_at;
            open.open = false;
            open.note = event.note || open.note;
            pushShift(profile.id,open);
            open = null;
          } else if (new Date(event.occurred_at).getTime() >= monthStart) {
            pushShift(profile.id,{
              date:localDateKey(event.occurred_at),
              departure:event.occurred_at,
              source:event.source,
              note:event.note,
              arrivalEvent:event
            },true);
          }
        }
      });
      if (open) pushShift(profile.id,open);
    });

    detailRows.sort((a,b) => a["Дата"].localeCompare(b["Дата"]) || a["Сотрудник"].localeCompare(b["Сотрудник"]));

    const summaryRows = [...employeeStats.values()].map(stats => ({
      "Сотрудник":stats.name,
      "Смен":stats.shifts,
      "План, ч":Number(stats.plannedHours.toFixed(2)),
      "Факт, ч":Number(stats.actualHours.toFixed(2)),
      "Отклонение, ч":Number((stats.actualHours-stats.plannedHours).toFixed(2)),
      "Опоздание, мин":stats.lateMinutes,
      "Ранний уход, мин":stats.earlyMinutes,
      "Аномалии":stats.anomalies,
      "Предварительное начисление, ₽":Number(stats.pay.toFixed(2))
    }));

    const workbook = XLSX.utils.book_new();
    const detailSheet = XLSX.utils.json_to_sheet(detailRows.length ? detailRows : [{"Информация":"За выбранный месяц смен нет"}]);
    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    detailSheet["!cols"] = [
      {wch:24},{wch:13},{wch:20},{wch:16},{wch:12},{wch:16},
      {wch:14},{wch:16},{wch:16},{wch:14},{wch:18},{wch:16},
      {wch:20},{wch:14},{wch:14},{wch:30},{wch:24}
    ];
    summarySheet["!cols"] = [
      {wch:24},{wch:10},{wch:13},{wch:13},{wch:16},
      {wch:17},{wch:17},{wch:12},{wch:27}
    ];
    XLSX.utils.book_append_sheet(workbook,detailSheet,"Детализация");
    XLSX.utils.book_append_sheet(workbook,summarySheet,"Сводка");

    const fileName = "Табель_ПФЦ_" + monthValue + ".xlsx";
    XLSX.writeFile(workbook,fileName);
    toast("Excel-файл сформирован.");
  } catch (error) {
    console.error("Excel export error:",error);
    toast(error.message || "Не удалось сформировать Excel.");
  } finally {
    button.disabled = false;
    button.textContent = "📥 Скачать Excel";
  }
}

async function loadTimesheetEmployeeDetails(profile, monthValue) {
  activeTimesheetProfile = profile;
  activeTimesheetMonth = monthValue;
  const {start,end,queryStart} = monthRange(monthValue);
  $("historyEmployeeName").textContent = profile.full_name + " · табель";
  $("historyContent").innerHTML = '<div class="loading-state">Загружаем смены…</div>';
  $("historyModal").hidden = false;
  const {data,error} = await db.from("attendance_events")
    .select("id,event_type,occurred_at,source,manual_shift_id,note")
    .eq("user_id",profile.id)
    .gte("occurred_at",queryStart.toISOString())
    .lt("occurred_at",end.toISOString())
    .order("occurred_at",{ascending:true})
    .limit(2000);
  if (error) throw error;
  window.__ckudManualShifts = [];
  const monthStart = start.getTime(), monthEnd = end.getTime(), now = Date.now();
  const days = new Map();
  let open = null, totalMs = 0, shiftCount = 0;
  const addShift = shift => {
    const from = shift.arrival ? new Date(shift.arrival).getTime() : null;
    const to = shift.departure ? new Date(shift.departure).getTime() : now;
    const overlap = from === null ? 0 : Math.max(0,Math.min(to,monthEnd)-Math.max(from,monthStart));
    if (overlap <= 0 && !shift.orphan) return;
    shift.duration = overlap;
    totalMs += overlap;
    const key = shift.date || localDateKey(shift.departure);
    if (!days.has(key)) days.set(key,[]);
    days.get(key).push(shift);
  };
  (data || []).forEach(event => {
    if (event.event_type === "check_in") {
      if (open) { open.unclosed = true; addShift(open); }
      open = {date:localDateKey(event.occurred_at),arrival:event.occurred_at,departure:null,open:true,source:event.source,manual_shift_id:event.manual_shift_id,note:event.note};
      if (event.source === "manual" && event.manual_shift_id) window.__ckudManualShifts.push(open);
    } else if (event.event_type === "check_out") {
      if (open) {
        open.departure = event.occurred_at;
        open.open = false;
        if (event.source === "manual") { open.source = "manual"; open.manual_shift_id = event.manual_shift_id; open.note = event.note || open.note; }
        if (open.source === "manual" && open.manual_shift_id) { const saved = window.__ckudManualShifts.find(item => item.manual_shift_id === open.manual_shift_id); if (saved) { saved.departure = event.occurred_at; saved.note = event.note || saved.note; } }
        addShift(open);
        open = null;
      } else if (new Date(event.occurred_at).getTime() >= monthStart) {
        addShift({date:localDateKey(event.occurred_at),departure:event.occurred_at,orphan:true,duration:0});
      }
    }
  });
  if (open) addShift(open);
  shiftCount = new Set([...days.entries()]
    .filter(([,items]) => items.some(item => !item.orphan))
    .map(([date]) => date)).size;
  const dayHtml = [...days.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([key,shifts]) => {
    const dayTotal = shifts.reduce((sum,shift)=>sum+(shift.duration||0),0);
    const dayPay = dayTotal / 3600000 * Number(profile.hourly_rate || 0);
    const shiftHtml = shifts.map(shift => {
      if (shift.orphan) return '<div class="history-event anomaly"><i class="out"></i><span>Уход без найденного прихода</span><b>'+formatTime(shift.departure)+'</b></div>';
      const label = shift.source === "manual" ? "Внесено руководителем" : shift.open ? "Смена открыта" : shift.unclosed ? "Нет закрытия" : "Отработано";
      const note = shift.note ? '<small class="manual-shift-note">'+escapeHtml(shift.note)+'</small>' : '';
      const actions = shift.source === "manual" && shift.manual_shift_id ? '<span class="manual-shift-actions"><button type="button" data-edit-manual-shift="'+escapeHtml(shift.manual_shift_id)+'">Изменить</button><button type="button" data-delete-manual-shift="'+escapeHtml(shift.manual_shift_id)+'">Удалить</button></span>' : '';
      return '<div class="history-event'+(shift.source === "manual" ? ' manual' : '')+'"><i></i><span>'+formatTime(shift.arrival)+' — '+(shift.departure?formatTime(shift.departure):'сейчас')+' · '+label+note+actions+'</span><b>'+formatDuration(shift.duration)+'</b></div>';
    }).join("");
    return '<div class="history-day"><div class="history-day-head"><b>'+formatDateKey(key)+'</b><span>'+formatDuration(dayTotal)+' · '+formatRubles(dayPay)+'</span></div><div class="history-events">'+shiftHtml+'</div></div>';
  }).join("");
  const monthName = new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric"}).format(start);
  $("historyContent").innerHTML =
    (currentProfile?.role === "manager" ? '<button type="button" class="primary-button manual-shift-add" data-add-manual-shift>＋ Добавить смену</button>' : '')+
    '<div class="timesheet-detail-summary"><div><span>Отработано за '+escapeHtml(monthName)+'</span><b>'+formatDuration(totalMs)+'</b></div><div><span>Смен</span><b>'+shiftCount+'</b></div></div>'+
    (dayHtml || '<div class="empty-state">За этот месяц отметок нет.</div>')+
    (currentProfile?.role === "manager" ? '<p class="form-hint manual-shift-footnote">Ручные смены отмечены отдельно и не меняют исходные NFC-отметки.</p>' : '');
}
function toLocalDateTimeInput(value) {
  const d = value ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) return "";
  const pad = n => String(n).padStart(2,"0");
  return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate())+"T"+pad(d.getHours())+":"+pad(d.getMinutes());
}
function openManualShiftModal(shift = null) {
  if (!activeTimesheetProfile || currentProfile?.role !== "manager") return;
  editingManualShiftId = shift?.manual_shift_id || null;
  $("manualShiftTitle").textContent = editingManualShiftId ? "Изменить ручную смену" : "Добавить смену задним числом";
  $("manualShiftEmployee").textContent = activeTimesheetProfile.full_name;
  $("manualShiftStart").value = shift?.arrival ? toLocalDateTimeInput(shift.arrival) : "";
  $("manualShiftEnd").value = shift?.departure ? toLocalDateTimeInput(shift.departure) : "";
  $("manualShiftNote").value = shift?.note || "";
  $("manualShiftHint").textContent = "";
  $("manualShiftSaveBtn").textContent = editingManualShiftId ? "Сохранить изменения" : "Добавить смену";
  $("manualShiftModal").hidden = false;
}
async function saveManualShift(event) {
  event.preventDefault();
  if (!activeTimesheetProfile || currentProfile?.role !== "manager") return;
  const startValue = $("manualShiftStart").value;
  const endValue = $("manualShiftEnd").value;
  const start = new Date(startValue), end = new Date(endValue);
  if (!startValue || !endValue || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start || end > new Date()) {
    $("manualShiftHint").textContent = "Укажите корректные дату и время. Уход должен быть позже прихода и не в будущем.";
    return;
  }
  const button = $("manualShiftSaveBtn");
  button.disabled = true;
  button.textContent = "Сохраняем…";
  try {
    const selectedMonth = start.getFullYear()+"-"+String(start.getMonth()+1).padStart(2,"0");
    $("timesheetMonth").value = selectedMonth;
    activeTimesheetMonth = selectedMonth;
    const params = {
      p_employee_id:activeTimesheetProfile.id,
      p_arrival:start.toISOString(),
      p_departure:end.toISOString(),
      p_note:$("manualShiftNote").value.trim() || null
    };
    const {error} = editingManualShiftId
      ? await db.rpc("manager_update_manual_shift",{p_shift_id:editingManualShiftId,...params})
      : await db.rpc("manager_add_manual_shift",params);
    if (error) throw error;
    $("manualShiftModal").hidden = true;
    toast(editingManualShiftId ? "Ручная смена изменена." : "Смена добавлена в табель.");
    await loadTimesheetEmployeeDetails(activeTimesheetProfile,activeTimesheetMonth);
    await refreshTimesheet();
  } catch (error) {
    $("manualShiftHint").textContent = error.message || "Не удалось сохранить смену.";
  } finally {
    button.disabled = false;
    button.textContent = editingManualShiftId ? "Сохранить изменения" : "Добавить смену";
  }
}
async function deleteManualShift(shiftId) {
  if (currentProfile?.role !== "manager" || !shiftId) return;
  if (!confirm("Удалить эту ручную смену из табеля? Исходные NFC-отметки не затрагиваются.")) return;
  try {
    const {error} = await db.rpc("manager_delete_manual_shift",{p_shift_id:shiftId});
    if (error) throw error;
    toast("Ручная смена удалена.");
    await loadTimesheetEmployeeDetails(activeTimesheetProfile,activeTimesheetMonth);
    await refreshTimesheet();
  } catch (error) {
    toast(error.message || "Не удалось удалить смену.");
  }
}
function localDateKey(value) {
  const d = new Date(value);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
function formatDateKey(key) {
  const [y,m,d] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long",year:"numeric"}).format(new Date(y,m-1,d));
}
function formatDuration(ms) {
  const minutes = Math.max(0,Math.round(ms/60000));
  return Math.floor(minutes/60) + " ч " + String(minutes%60).padStart(2,"0") + " мин";
}
async function loadEmployeeHistory(profile) {
  $("historyEmployeeName").textContent = profile.id === currentUser.id && currentProfile.role === "employee"
    ? "Моя история смен" : profile.full_name;
  $("historyContent").innerHTML = '<div class="loading-state">Загружаем историю…</div>';
  $("historyModal").hidden = false;
  const {data,error} = await db.from("attendance_events")
    .select("id,event_type,occurred_at,source,note")
    .eq("user_id",profile.id)
    .order("occurred_at",{ascending:true})
    .limit(1000);
  if (error) throw error;
  const events = data || [];
  if (!events.length) {
    $("historyContent").innerHTML = '<div class="empty-state">Пока нет завершённых смен и отметок.</div>';
    return;
  }

  const days = new Map();
  let openShift = null;
  events.forEach(event => {
    if (event.event_type === "check_in") {
      if (openShift) {
        openShift.unclosed = true;
        addShiftToDay(openShift);
      }
      openShift = {date:localDateKey(event.occurred_at),arrival:event.occurred_at,departure:null,open:true,source:event.source,note:event.note};
    } else if (event.event_type === "check_out") {
      if (openShift) {
        openShift.departure = event.occurred_at;
        openShift.open = false;
        addShiftToDay(openShift);
        openShift = null;
      } else {
        const date = localDateKey(event.occurred_at);
        if (!days.has(date)) days.set(date,[]);
        days.get(date).push({date,arrival:null,departure:event.occurred_at,orphan:true,duration:0});
      }
    }
  });
  if (openShift) addShiftToDay(openShift);

  function addShiftToDay(shift) {
    if (!days.has(shift.date)) days.set(shift.date,[]);
    const start = shift.arrival ? new Date(shift.arrival).getTime() : 0;
    const end = shift.departure ? new Date(shift.departure).getTime() : Date.now();
    shift.duration = shift.arrival ? Math.max(0,end-start) : 0;
    days.get(shift.date).push(shift);
  }

  const html = [...days.entries()].sort((a,b)=>b[0].localeCompare(a[0])).map(([key,shifts]) => {
    const total = shifts.reduce((sum,shift)=>sum+(shift.duration||0),0);
    const rows = shifts.map(shift => {
      if (shift.orphan) return '<div class="history-shift anomaly"><div class="history-shift-times"><span>Нет пары прихода</span><b>Уход · '+formatTime(shift.departure)+'</b></div></div>';
      return '<div class="history-shift'+(shift.open ? ' is-open' : '')+'"><div class="history-shift-times"><span>Приход <b>'+formatTime(shift.arrival)+'</b></span><span>Уход <b>'+(shift.departure ? formatTime(shift.departure) : '—:—')+'</b></span></div><div class="history-shift-total">'+formatDuration(shift.duration)+(shift.open ? ' · смена открыта' : '')+(shift.source === "manual" ? ' · внесено руководителем' : '')+'</div></div>';
    }).join("");
    return '<section class="history-day"><div class="history-day-head"><b>'+formatDateKey(key)+'</b><span>'+formatDuration(total)+(shifts.some(shift=>shift.open) ? ' · открыта' : '')+'</span></div>'+rows+'</section>';
  }).join("");
  $("historyContent").innerHTML = html + '<p class="form-hint">Показаны последние 1000 отметок. Время считается по фактической паре приход–уход.</p>';
}
function plural(value, forms) {
  const n = Math.abs(value) % 100, last = n % 10;
  if (n > 10 && n < 20) return forms[2];
  if (last > 1 && last < 5) return forms[1];
  if (last === 1) return forms[0];
  return forms[2];
}
async function refreshEmployee() {
  const {start:todayStart,end:todayEnd} = dayBounds();
  const weekStart = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const monthStart = new Date(new Date().getFullYear(),new Date().getMonth(),1);
  const queryStart = monthStart < weekStart ? monthStart : weekStart;
  const {data,error} = await db.from("attendance_events")
    .select("id,event_type,occurred_at")
    .eq("user_id",currentUser.id)
    .gte("occurred_at",queryStart.toISOString())
    .order("occurred_at",{ascending:true});
  if (error) throw error;
  const events = data || [];
  const todayEvents = events.filter(event => {
    const time = new Date(event.occurred_at);
    return time >= new Date(todayStart) && time < new Date(todayEnd);
  });
  let open = false, arrival = null, departure = null;
  todayEvents.forEach(event => {
    if (event.event_type === "check_in") {open = true; arrival = event;}
    else if (event.event_type === "check_out" && open) {open = false; departure = event;}
  });

  $("employeeName").textContent = currentProfile.full_name;
  setLastUpdated();
  $("employeeDate").textContent = formatLongDate();
  $("employeeStatus").textContent = open ? "Вы на смене" : departure ? "Смена завершена" : "Не на смене";
  $("employeeStatusDot").style.background = open ? "#23845b" : "#89929d";
  $("employeeStatusCard").classList.toggle("is-working",open);
  $("employeeStatusCard").classList.toggle("is-finished",!open);
  $("arrivalTime").textContent = arrival ? formatTime(arrival.occurred_at) : "—:—";
  $("departureTime").textContent = departure && !open ? formatTime(departure.occurred_at) : "—:—";
  $("employeeMessage").textContent = open ? "Не забудьте отметить уход у NFC-метки." : "Когда начнёте работу, приложите телефон к NFC-метке на входе.";
  $("employeeShiftDuration").hidden = !open || !arrival;
  $("employeeShiftDuration").textContent = open && arrival ? "На смене: " + formatDuration(Date.now() - new Date(arrival.occurred_at).getTime()) : "";

  const lastEvent = events.length ? events[events.length-1] : null;
  $("employeeLastMark").textContent = lastEvent
    ? "Последняя отметка: " + (lastEvent.event_type === "check_in" ? "приход" : "уход") + " · " + formatDateKey(localDateKey(lastEvent.occurred_at)) + " в " + formatTime(lastEvent.occurred_at)
    : "Отметок пока нет.";

  function summarizeAttendance(list, includeOpen) {
    let milliseconds=0, openAt=null;
    const days=new Set();
    list.forEach(event=>{
      if(event.event_type==="check_in"){
        days.add(localDateKey(event.occurred_at));
        if(openAt===null) openAt=new Date(event.occurred_at).getTime();
      }else if(event.event_type==="check_out"&&openAt!==null){
        milliseconds+=Math.max(0,new Date(event.occurred_at).getTime()-openAt);
        openAt=null;
      }
    });
    if(includeOpen&&openAt!==null) milliseconds+=Math.max(0,Date.now()-openAt);
    return {days:days.size,milliseconds};
  }
  const weekEvents=events.filter(event=>new Date(event.occurred_at)>=weekStart);
  const weekSummary=summarizeAttendance(weekEvents,true);
  const monthSummary=summarizeAttendance(events,true);
  const hoursText=ms=>(ms/3600000).toLocaleString("ru-RU",{minimumFractionDigits:1,maximumFractionDigits:1})+" ч";
  $("employeeWeekShifts").textContent=String(weekSummary.days);
  $("employeeWeekHours").textContent=hoursText(weekSummary.milliseconds);
  $("employeeMonthShifts").textContent=String(monthSummary.days);
  $("employeeMonthHours").textContent=hoursText(monthSummary.milliseconds);
}
function employeeCalendarKey(date) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
}
function employeeCalendarMove(delta) {
  employeeCalendarDate = new Date(employeeCalendarDate.getFullYear(),employeeCalendarDate.getMonth()+delta,1);
  loadEmployeeCalendar().catch(error => toast(error.message || "Не удалось загрузить календарь."));
}
async function loadEmployeeCalendar() {
  const year=employeeCalendarDate.getFullYear(), month=employeeCalendarDate.getMonth();
  const first=new Date(year,month,1), last=new Date(year,month+1,0);
  const fromKey=employeeCalendarKey(first), toKey=employeeCalendarKey(last);
  $("employeeCalendarMonth").textContent=new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric"}).format(first);
  $("employeeCalendarGrid").innerHTML='<div class="loading-state">Загружаем…</div>';
  const fromTs=new Date(year,month,1).toISOString(), toTs=new Date(year,month+1,1).toISOString();
  const [planResult,eventResult]=await Promise.all([
    db.from("pfc_schedule_entries").select("id,work_date,status,planned_start,planned_end,planned_hours,note,source").eq("employee_id",currentUser.id).gte("work_date",fromKey).lte("work_date",toKey),
    db.from("attendance_events").select("event_type,occurred_at").eq("user_id",currentUser.id).gte("occurred_at",fromTs).lt("occurred_at",toTs).order("occurred_at",{ascending:true})
  ]);
  if(planResult.error) throw planResult.error;
  if(eventResult.error) throw eventResult.error;
  employeeCalendarEntries=planResult.data||[];
  employeeCalendarActual=new Map();
  (eventResult.data||[]).forEach(event=>{
    const key=localDateKey(event.occurred_at);
    if(!employeeCalendarActual.has(key)) employeeCalendarActual.set(key,[]);
    employeeCalendarActual.get(key).push(event);
  });
  const firstOffset=(first.getDay()+6)%7, days=[];
  for(let n=0;n<firstOffset;n++) days.push(null);
  for(let day=1;day<=last.getDate();day++) days.push(new Date(year,month,day));
  const todayKey=employeeCalendarKey(new Date());
  $("employeeCalendarGrid").innerHTML=days.map(date=>{
    if(!date)return '<span class="employee-calendar-empty"></span>';
    const key=employeeCalendarKey(date);
    const plan=employeeCalendarEntries.find(e=>e.work_date===key&&["work","extra_work"].includes(e.status));
    const actual=employeeCalendarActual.has(key);
    const state=actual?"fact":plan?(key<todayKey?"missed":"plan"):"";
    return '<button type="button" class="employee-calendar-day '+state+(key===todayKey?' today':'')+'" data-employee-day="'+key+'">'+date.getDate()+(state?'<i></i>':'')+'</button>';
  }).join("");
  const selected=todayKey>=fromKey&&todayKey<=toKey?todayKey:fromKey;
  renderEmployeeCalendarDetail(selected);
}
function renderEmployeeCalendarDetail(key) {
  const date=new Date(Number(key.slice(0,4)),Number(key.slice(5,7))-1,Number(key.slice(8,10)));
  const plan=employeeCalendarEntries.find(e=>e.work_date===key&&["work","extra_work"].includes(e.status));
  const actual=employeeCalendarActual.get(key)||[];
  const arrivals=actual.filter(e=>e.event_type==="check_in"), departures=actual.filter(e=>e.event_type==="check_out");
  const actualText=arrivals.length?"Факт: "+formatTime(arrivals[0].occurred_at)+(departures.length?" – "+formatTime(departures[departures.length-1].occurred_at):" · смена открыта"):"";
  let planText="";
  if(plan) planText="План: "+(plan.planned_start&&plan.planned_end?formatTime("2000-01-01T"+plan.planned_start)+" – "+formatTime("2000-01-01T"+plan.planned_end):"рабочий день");
  else if(employeeCalendarEntries.some(e=>e.work_date===key&&e.status==="day_off")) planText="По графику выходной";
  $("employeeCalendarDetail").innerHTML='<strong>'+escapeHtml(formatDateKey(key))+'</strong><span>'+escapeHtml([planText,actualText].filter(Boolean).join(" · ")||"На этот день записей нет.")+'</span>';
  document.querySelectorAll(".employee-calendar-day").forEach(button=>button.classList.toggle("selected",button.dataset.employeeDay===key));
}
function getBrowserPosition() {
  return new Promise((resolve,reject)=>{
    if(!navigator.geolocation){reject(new Error("Геолокация не поддерживается этим браузером."));return;}
    navigator.geolocation.getCurrentPosition(
      position=>resolve({
        latitude:position.coords.latitude,
        longitude:position.coords.longitude,
        accuracy:position.coords.accuracy
      }),
      error=>{
        const messages={
          1:"Нет доступа к геолокации. Разрешите доступ к местоположению в настройках браузера.",
          2:"Не удалось определить местоположение. Проверьте GPS и попробуйте ещё раз.",
          3:"Истекло время ожидания GPS. Попробуйте ещё раз на улице или возле окна."
        };
        reject(new Error(messages[error.code]||"Не удалось получить геолокацию."));
      },
      {enableHighAccuracy:true,maximumAge:0,timeout:25000}
    );
  });
}
async function loadGeofenceSettings(){
  const status=$("geofenceStatus");
  if(!status)return;
  status.textContent="Загружаем настройки…";
  try{
    const {data,error}=await db.rpc("get_pfc_geofence_settings");
    if(error)throw error;
    const row=Array.isArray(data)?data[0]:data;
    $("geofenceRadius").value=row?.radius_m||100;
    $("geofenceCoordinates").textContent=row?.is_configured
      ? Number(row.latitude).toFixed(6)+", "+Number(row.longitude).toFixed(6)
      : "Не установлены";
    status.textContent=row?.is_configured?"Геоконтроль настроен · радиус "+row.radius_m+" м":"Координаты ПФЦ ещё не установлены";
  }catch(error){
    status.textContent="Не удалось загрузить настройки";
    $("geofenceHint").textContent=error.message||"Ошибка загрузки настроек.";
  }
}
async function setGeofenceLocation(){
  const button=$("setGeofenceLocationBtn"), hint=$("geofenceHint");
  button.disabled=true;button.textContent="Определяем координаты…";hint.textContent="Разрешите доступ к геолокации и дождитесь определения позиции.";
  try{
    const position=await getBrowserPosition();
    if(position.accuracy>100)throw new Error("Точность GPS сейчас "+Math.round(position.accuracy)+" м. Нужна точность 100 м или лучше. Попробуйте ещё раз на территории ПФЦ.");
    const radius=Number($("geofenceRadius").value||100);
    const {error}=await db.rpc("manager_set_pfc_geofence",{
      p_latitude:position.latitude,
      p_longitude:position.longitude,
      p_radius_m:radius
    });
    if(error)throw error;
    $("geofenceCoordinates").textContent=position.latitude.toFixed(6)+", "+position.longitude.toFixed(6);
    $("geofenceStatus").textContent="Геоконтроль настроен · радиус "+radius+" м";
    hint.textContent="Координаты ПФЦ сохранены. Точность GPS: "+Math.round(position.accuracy)+" м.";
    toast("Координаты ПФЦ сохранены.");
  }catch(error){hint.textContent=error.message||"Не удалось сохранить координаты.";}
  finally{button.disabled=false;button.textContent="Установить координаты ПФЦ по GPS";}
}
async function recordAttendance(eventType) {
  if (attendanceBusy) return;
  attendanceBusy = true;
  try {
    const position=await getBrowserPosition();
    const {data,error} = await db.rpc("record_attendance_geofenced",{
      p_event_type:eventType,
      p_latitude:position.latitude,
      p_longitude:position.longitude,
      p_accuracy_m:position.accuracy
    });
    if (error) throw error;
    if(data?.success===false) throw new Error(data.message||"Отметка отклонена геоконтролем.");
    const message = eventType === "check_in" ? "Приход записан" : "Уход записан";
    $("nfcResult").textContent = "✓ " + message + " · " + formatTime(data?.occurred_at || new Date());
    $("nfcResult").hidden = false;
    $("nfcResult").classList.remove("success-pop");
    void $("nfcResult").offsetWidth;
    $("nfcResult").classList.add("success-pop");
    toast(message);
    await refreshEmployee();
  } catch (error) {
    $("nfcResult").textContent = error.message || "Не удалось записать отметку";
    $("nfcResult").hidden = false;
    toast(error.message || "Не удалось записать отметку.");
  } finally {
    attendanceBusy = false;
  }
}
async function handleNfcAction() {
  const action = new URLSearchParams(location.search).get("action");
  if (!["check-in","check-out"].includes(action)) return;
  if (currentProfile.role !== "employee") {
    toast("Отметки доступны только сотрудникам.");
  } else {
    await recordAttendance(action === "check-in" ? "check_in" : "check_out");
  }
  history.replaceState({}, "", location.pathname);
}
function setLastUpdated() {
  const node = $("lastUpdated");
  if (node) node.textContent = "Обновлено в " + formatTime(new Date());
}
async function refreshCurrentView(showMessage = false) {
  const indicator = $("pullIndicator");
  if (indicator) { indicator.classList.add("refreshing"); indicator.textContent = "Обновляем…"; }
  try {
    if (currentProfile?.role === "manager") {
      await refreshManager();
      if (!$("timesheetSection").hidden) await refreshTimesheet();
      if (!$("scheduleCalendarSection").hidden) await refreshScheduleCalendar();
    }
    else if (currentProfile?.role === "employee") await refreshEmployee();
    setLastUpdated();
    if (showMessage) toast("Данные обновлены.");
  } catch (error) {
    toast(error.message || "Не удалось обновить данные.");
  } finally {
    if (indicator) {
      indicator.classList.remove("refreshing");
      indicator.textContent = "Потяните вниз, чтобы обновить";
    }
  }
}
function setupPullToRefresh() {
  const indicator = $("pullIndicator");
  document.addEventListener("touchstart", event => {
    pullAllowed = window.scrollY <= 2 && !document.querySelector(".modal-backdrop:not([hidden])");
    pullStartY = pullAllowed ? event.touches[0].clientY : 0;
  }, {passive:true});
  document.addEventListener("touchend", event => {
    if (!pullAllowed || !pullStartY) return;
    const distance = event.changedTouches[0].clientY - pullStartY;
    pullAllowed = false; pullStartY = 0;
    if (distance > 85) refreshCurrentView(true);
  }, {passive:true});
}
function startAutoRefresh() {
  clearInterval(refreshTimer);
  refreshTimer = setInterval(() => {
    if (currentProfile?.role === "manager" && !$("managerView").hidden) {
      refreshManager().then(() => !$("timesheetSection").hidden ? refreshTimesheet() : null).catch(error => toast(error.message));
    }
    else if (currentProfile?.role === "employee" && !$("employeeView").hidden) refreshEmployee().catch(error => toast(error.message));
  }, 30000);
}
async function createEmployee(event) {
  event.preventDefault();
  const fullName = $("newEmployeeName").value.trim();
  const username = $("newEmployeeUsername").value.trim().toLowerCase();
  const password = $("newEmployeePassword").value;
  if (!fullName || !/^[a-z0-9._-]{3,24}$/.test(username) || password.length < 8) {
    toast("Проверьте ФИО, логин (3–24 символа) и пароль (от 8 символов).");
    return;
  }
  const button = $("createEmployeeBtn");
  button.disabled = true;
  button.textContent = "Создаём…";
  try {
    const {data:sessionData} = await db.auth.getSession();
    const {data,error} = await db.functions.invoke("create-employee",{
      body:{full_name:fullName,username,password},
      headers:{Authorization:"Bearer " + sessionData.session.access_token}
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    $("createEmployeeForm").reset();
    toast("Сотрудник добавлен.");
    await refreshManager();
  } catch (error) {
    toast(error.message || "Не удалось добавить сотрудника. Проверьте Edge Function create-employee.");
  } finally {
    button.disabled = false;
    button.textContent = "Добавить сотрудника";
  }
}
async function saveEmployeeEdits(event) {
  event.preventDefault();
  const employeeId = $("editEmployeeId").value;
  const fullName = $("editEmployeeName").value.trim();
  const username = $("editEmployeeUsername").value.trim().toLowerCase();
  const hourlyRate = Number($("editEmployeeRate").value);
  const password = $("editEmployeePassword").value;
  if (!fullName || !/^[a-z0-9._-]{3,24}$/.test(username) || !Number.isFinite(hourlyRate) || hourlyRate < 0 || (password && password.length < 8)) {
    $("editEmployeeHint").textContent = "Проверьте ФИО, логин, ставку и пароль (если меняете — от 8 символов).";
    return;
  }
  const button = $("saveEmployeeEditsBtn");
  button.disabled = true;
  button.textContent = "Сохраняем…";
  try {
    const {data:sessionData} = await db.auth.getSession();
    const {data,error} = await db.functions.invoke("update-employee", {
      body:{employee_id:employeeId,full_name:fullName,username,hourly_rate:hourlyRate,...(password ? {password} : {})},
      headers:{Authorization:"Bearer " + sessionData.session.access_token}
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    $("editEmployeeModal").hidden = true;
    toast("Карточка сотрудника обновлена.");
    await refreshManager();
  } catch (error) {
    $("editEmployeeHint").textContent = error.message || "Не удалось сохранить изменения.";
  } finally {
    button.disabled = false;
    button.textContent = "Сохранить";
  }
}

let scheduleEmployee = null;
const scheduleTypeLabels = {
  five_two:"5/2", rotation:"Сменный цикл", weekly_custom:"Индивидуальный по неделе",
  individual:"Индивидуальный", free_norm:"Свободное посещение с нормой", free_unlimited:"Свободное посещение без нормы"
};
function scheduleLocalDate(date = new Date()) {
  const d = new Date(date);
  return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");
}
function scheduleTypeChanged() {
  const type = $("schedulePatternType").value;
  $("scheduleWeekFields").hidden = !["five_two","weekly_custom","individual"].includes(type);
  $("scheduleRotationFields").hidden = type !== "rotation";
  $("scheduleTimeFields").hidden = ["free_norm","free_unlimited"].includes(type);
  $("scheduleNormFields").hidden = type !== "free_norm";
  if (type === "five_two") {
    document.querySelectorAll("[name='scheduleDay']").forEach(input => { input.checked = Number(input.value) <= 5; });
  }
}
async function openEmployeeSchedule(profile) {
  if (!profile || currentProfile?.role !== "manager") return;
  scheduleEmployee = profile;
  $("employeeActionsModal").hidden = true;
  $("scheduleEmployeeName").textContent = profile.full_name;
  $("schedulePatternType").value = "five_two";
  $("scheduleValidFrom").value = scheduleLocalDate();
  $("scheduleStartTime").value = "09:00";
  $("scheduleEndTime").value = "18:00";
  $("scheduleBreakMinutes").value = "60";
  $("scheduleRotationWork").value = "2";
  $("scheduleRotationOff").value = "2";
  $("scheduleCycleStart").value = scheduleLocalDate();
  $("scheduleNormPeriod").value = "week";
  $("scheduleNormHours").value = "20";
  $("scheduleNote").value = "";
  document.querySelectorAll("[name='scheduleDay']").forEach(input => { input.checked = Number(input.value) <= 5; });
  $("scheduleHint").textContent = "Загружаем текущие настройки…";
  $("scheduleModal").hidden = false;
  try {
    const {data,error} = await db.from("pfc_employee_schedule_settings")
      .select("id,pattern_type,config,valid_from,note")
      .eq("employee_id",profile.id).eq("is_active",true).maybeSingle();
    if (error) throw error;
    if (data) {
      const c = data.config || {};
      $("schedulePatternType").value = data.pattern_type;
      $("scheduleValidFrom").value = data.valid_from || scheduleLocalDate();
      $("scheduleStartTime").value = c.start_time || "09:00";
      $("scheduleEndTime").value = c.end_time || "18:00";
      $("scheduleBreakMinutes").value = String(c.break_minutes ?? 60);
      $("scheduleRotationWork").value = c.work_days || 2;
      $("scheduleRotationOff").value = c.off_days || 2;
      $("scheduleCycleStart").value = c.cycle_start || scheduleLocalDate();
      $("scheduleNormPeriod").value = c.norm_period || "week";
      $("scheduleNormHours").value = c.norm_hours ?? 20;
      $("scheduleNote").value = data.note || "";
      const days = c.work_days instanceof Array ? c.work_days : c.days ? Object.keys(c.days).filter(k => c.days[k]?.working).map(Number) : [1,2,3,4,5];
      document.querySelectorAll("[name='scheduleDay']").forEach(input => { input.checked = days.includes(Number(input.value)); });
    }
    scheduleTypeChanged();
    $("scheduleHint").textContent = data ? "Настройки загружены. Можно изменить и сохранить." : "График ещё не задан. Выберите тип и параметры.";
  } catch (error) {
    $("scheduleHint").textContent = "Не удалось загрузить настройки: " + (error.message || "ошибка");
  }
}
async function saveEmployeeSchedule(event) {
  event.preventDefault();
  if (!scheduleEmployee || currentProfile?.role !== "manager") return;
  const type = $("schedulePatternType").value;
  const validFrom = $("scheduleValidFrom").value;
  if (!validFrom) { $("scheduleHint").textContent = "Укажите дату начала действия графика."; return; }
  const config = {};
  const selectedDays = [...document.querySelectorAll("[name='scheduleDay']:checked")].map(input => Number(input.value));
  if (["five_two","weekly_custom","individual"].includes(type) && !selectedDays.length) {
    $("scheduleHint").textContent = "Выберите хотя бы один рабочий день."; return;
  }
  if (type === "five_two") config.work_days = selectedDays;
  if (!["free_norm","free_unlimited"].includes(type)) {
    config.start_time = $("scheduleStartTime").value;
    config.end_time = $("scheduleEndTime").value;
    config.break_minutes = Number($("scheduleBreakMinutes").value || 0);
    if (!config.start_time || !config.end_time || config.start_time === config.end_time) {
      $("scheduleHint").textContent = "Проверьте время начала и окончания смены."; return;
    }
  }
  if (["weekly_custom","individual"].includes(type)) {
    config.days = Object.fromEntries(selectedDays.map(day => [String(day), {
      working:true, start_time:config.start_time, end_time:config.end_time, break_minutes:config.break_minutes
    }]));
  }
  if (type === "rotation") {
    config.work_days = Number($("scheduleRotationWork").value);
    config.off_days = Number($("scheduleRotationOff").value);
    config.cycle_start = $("scheduleCycleStart").value;
    if (!config.work_days || !config.off_days || !config.cycle_start) {
      $("scheduleHint").textContent = "Заполните цикл рабочих и выходных дней."; return;
    }
  }
  if (type === "free_norm") {
    config.norm_period = $("scheduleNormPeriod").value;
    config.norm_hours = Number($("scheduleNormHours").value);
    if (!Number.isFinite(config.norm_hours) || config.norm_hours <= 0) {
      $("scheduleHint").textContent = "Укажите норму часов больше нуля."; return;
    }
  }
  const button = $("scheduleSaveBtn");
  button.disabled = true;
  button.textContent = "Сохраняем…";
  $("scheduleHint").textContent = "";
  try {
    const {data:existing,error:readError} = await db.from("pfc_employee_schedule_settings")
      .select("id").eq("employee_id",scheduleEmployee.id).eq("is_active",true).maybeSingle();
    if (readError) throw readError;
    const payload = {
      employee_id:scheduleEmployee.id, pattern_type:type, config,
      valid_from:validFrom, valid_to:null, is_active:true,
      note:$("scheduleNote").value.trim() || null,
      created_by:currentUser.id, updated_at:new Date().toISOString()
    };
    const result = existing
      ? await db.from("pfc_employee_schedule_settings").update(payload).eq("id",existing.id)
      : await db.from("pfc_employee_schedule_settings").insert(payload);
    if (result.error) throw result.error;
    $("scheduleModal").hidden = true;
    toast("График сотрудника сохранён.");
    // Rebuild visible dates immediately using the newly saved setting.
    if($("scheduleCalendarGrid")){
      await refreshScheduleCalendar();
    }
  } catch (error) {
    $("scheduleHint").textContent = error.message || "Не удалось сохранить график.";
  } finally {
    button.disabled = false;
    button.textContent = "Сохранить график";
  }
}


function localDateKey(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.getFullYear()+"-"+String(date.getMonth()+1).padStart(2,"0")+"-"+String(date.getDate()).padStart(2,"0");
}
function parseLocalDate(value) {
  const [y,m,d] = value.split("-").map(Number);
  return new Date(y,m-1,d);
}
function calendarRange() {
  const anchor = new Date(scheduleCalendarDate.getFullYear(),scheduleCalendarDate.getMonth(),scheduleCalendarDate.getDate());
  let start, end;
  if (scheduleCalendarMode === "week" || scheduleCalendarMode === "14days") {
    start = new Date(anchor);
    const weekday = (start.getDay()+6)%7;
    start.setDate(start.getDate()-weekday);
    if (scheduleCalendarMode === "14days") end = new Date(start.getFullYear(),start.getMonth(),start.getDate()+14);
    else end = new Date(start.getFullYear(),start.getMonth(),start.getDate()+7);
  } else {
    start = new Date(anchor.getFullYear(),anchor.getMonth(),1);
    start.setDate(start.getDate()-((start.getDay()+6)%7));
    end = new Date(start.getFullYear(),start.getMonth(),start.getDate()+42);
  }
  return {start,end};
}
function calendarTitle(start,end) {
  const fmt = new Intl.DateTimeFormat("ru-RU",{day:"numeric",month:"long"});
  if (scheduleCalendarMode === "month") return new Intl.DateTimeFormat("ru-RU",{month:"long",year:"numeric"}).format(scheduleCalendarDate);
  const last = new Date(end); last.setDate(last.getDate()-1);
  return fmt.format(start)+" — "+fmt.format(last)+(start.getFullYear()===last.getFullYear()?" "+last.getFullYear():"");
}
function schedulePlanFactState(entry,summary,key){
  // Любая фактическая работа имеет приоритет над планом.
  if(summary)return "fact";
  // Свободное посещение не является запланированной сменой.
  if(!entry||entry.status==="free_visit"||!["work","extra_work"].includes(entry.status))return "neutral";
  return key<localDateKey(new Date())?"warning":"plan";
}
function scheduleStatusLabel(entry) {
  return ({work:"Работа",extra_work:"Доп. смена",day_off:"Выходной",vacation:"Отпуск",sick_leave:"Больничный",free_visit:"Свободное посещение"})[entry.status] || entry.status;
}
async function refreshScheduleCalendar() {
  const grid = $("scheduleCalendarGrid");
  if (!grid) return;
  grid.innerHTML = '<div class="loading-state">Формируем календарь…</div>';
  const {start,end} = calendarRange();
  const from = localDateKey(start), toDate = new Date(end); toDate.setDate(toDate.getDate()-1);
  const to = localDateKey(toDate);
  $("scheduleCalendarTitle").textContent = calendarTitle(start,end);
  const generated = await db.rpc("pfc_generate_schedule",{p_from:from,p_to:to});
  if (generated.error) throw generated.error;
  const eventFrom = new Date(start); eventFrom.setDate(eventFrom.getDate()-2);
  const [profilesResult,entriesResult,eventsResult] = await Promise.all([
    db.from("profiles").select("id,full_name,is_active").eq("role","employee").eq("is_active",true).order("full_name"),
    db.from("pfc_schedule_entries").select("id,employee_id,work_date,status,planned_start,planned_end,planned_hours,note,source").gte("work_date",from).lte("work_date",to).order("planned_start",{ascending:true}),
    db.from("attendance_events").select("id,user_id,event_type,occurred_at,source").order("occurred_at",{ascending:true}).limit(10000)
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (entriesResult.error) throw entriesResult.error;
  if (eventsResult.error) throw eventsResult.error;
  const profiles = profilesResult.data || [];
  const names = new Map(profiles.map(p=>[p.id,p.full_name]));
  const actualByDay = new Map(), openByEmployee = new Map();
  (eventsResult.data || []).forEach(event=>{
    let shift=openByEmployee.get(event.user_id);
    if(event.event_type==="check_in"){
      shift={employee_id:event.user_id,arrival:event.occurred_at,departure:null};
      openByEmployee.set(event.user_id,shift);
      const day=localDateKey(event.occurred_at);
      if(!actualByDay.has(day))actualByDay.set(day,[]);
      actualByDay.get(day).push(shift);
    }else if(event.event_type==="check_out"){
      if(shift){shift.departure=event.occurred_at;openByEmployee.delete(event.user_id);}
      else{
        const day=localDateKey(event.occurred_at);
        if(!actualByDay.has(day))actualByDay.set(day,[]);
        actualByDay.get(day).push({employee_id:event.user_id,arrival:null,departure:event.occurred_at});
      }
    }
  });
  window.__scheduleActualByDay=actualByDay;
  window.__scheduleProfileNames = Object.fromEntries(names);
  scheduleCalendarEntries = entriesResult.data || [];
  const byDay = new Map();
  scheduleCalendarEntries.forEach(entry=>{
    if (!byDay.has(entry.work_date)) byDay.set(entry.work_date,[]);
    byDay.get(entry.work_date).push(entry);
  });
  const days = [];
  for(let d=new Date(start);d<end;d.setDate(d.getDate()+1)) days.push(new Date(d));
  const weekdays = ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];
  grid.innerHTML = weekdays.map(x=>'<div class="schedule-weekday">'+x+'</div>').join("") + days.map(day=>{
    const key=localDateKey(day), entries=byDay.get(key)||[];
    const working=entries.filter(e=>["work","extra_work"].includes(e.status));
    const off=entries.filter(e=>e.status==="day_off").length;
    const isToday=key===localDateKey(new Date());
    const outside=day.getMonth()!==scheduleCalendarDate.getMonth() && scheduleCalendarMode==="month";
    const actualRows=actualByDay.get(key)||[],actualEmployees=new Map();actualRows.forEach(row=>{if(!actualEmployees.has(row.employee_id))actualEmployees.set(row.employee_id,[]);actualEmployees.get(row.employee_id).push(row);});
    const plannedByEmployee=new Map(working.map(e=>[e.employee_id,e])),employeeIds=[...new Set([...plannedByEmployee.keys(),...actualEmployees.keys()])];
    const chips=employeeIds.slice(0,3).map(id=>{
      const entry=plannedByEmployee.get(id),name=names.get(id)||"Сотрудник";
      const summary=summarizeActualShifts(actualEmployees.get(id)||[]);
      const state=schedulePlanFactState(entry,summary,key);
      return '<span class="schedule-day-person"><b class="schedule-person-name name-'+state+'">'+escapeHtml(name)+'</b></span>';
    }).join("");
    return '<button type="button" class="schedule-day-cell'+(isToday?' today':'')+(outside?' outside':'')+'" data-schedule-date="'+key+'"><span class="schedule-day-number">'+day.getDate()+'</span><span class="schedule-day-count">'+employeeIds.length+' работают'+(off?' · '+off+' выходн.':'')+'</span><span class="schedule-day-chips">'+chips+(employeeIds.length>3?'<i>+'+(employeeIds.length-3)+'</i>':'')+'</span></button>';
  }).join("");
  $("scheduleCalendarMeta").textContent = profiles.length+" активных сотрудников · "+scheduleCalendarEntries.length+" записей плана";
  renderScheduleDayDetails(localDateKey(scheduleCalendarDate));
  refreshScheduleActualForDate(localDateKey(scheduleCalendarDate)).catch(error=>toast(error.message||"Не удалось загрузить NFC-отметки."));
}
async function refreshScheduleActualForDate(key) {
  // Load the same complete attendance history used by the employee history card.
  // This avoids missing older or timezone-shifted events due to a date-window filter.
  const {data,error}=await db.from("attendance_events")
    .select("id,user_id,event_type,occurred_at,source")
    .order("occurred_at",{ascending:true})
    .limit(10000);
  if(error) throw error;
  const byDay=new Map(), open=new Map();
  (data||[]).forEach(event=>{
    const current=open.get(event.user_id);
    if(event.event_type==="check_in"){
      const shift={employee_id:event.user_id,arrival:event.occurred_at,departure:null,source:event.source};
      open.set(event.user_id,shift);
      const day=localDateKey(event.occurred_at);
      if(!byDay.has(day))byDay.set(day,[]);
      byDay.get(day).push(shift);
    }else if(event.event_type==="check_out"){
      if(current){current.departure=event.occurred_at;open.delete(event.user_id);}
      else{
        const day=localDateKey(event.occurred_at);
        if(!byDay.has(day))byDay.set(day,[]);
        byDay.get(day).push({employee_id:event.user_id,arrival:null,departure:event.occurred_at,source:event.source});
      }
    }
  });
  window.__scheduleActualByDay=byDay;
  if(selectedScheduleDate===key) renderScheduleDayDetails(key);
}
function summarizeActualShifts(shifts){const valid=(shifts||[]).filter(s=>s.arrival||s.departure);if(!valid.length)return null;const starts=valid.filter(s=>s.arrival).map(s=>new Date(s.arrival).getTime()).filter(Number.isFinite),ends=valid.filter(s=>s.departure).map(s=>new Date(s.departure).getTime()).filter(Number.isFinite);const start=starts.length?Math.min(...starts):null,end=ends.length?Math.max(...ends):null;const totalMs=valid.reduce((sum,s)=>{if(!s.arrival||!s.departure)return sum;const a=new Date(s.arrival).getTime(),b=new Date(s.departure).getTime();return b>a?sum+b-a:sum;},0);return {start,end,totalMs};}
function actualSummaryText(s){if(!s)return '';return (s.start?formatTime(new Date(s.start).toISOString()):'—:—')+'–'+(s.end?formatTime(new Date(s.end).toISOString()):'ещё')+' · '+formatDuration(s.totalMs);}
function renderScheduleDayDetails(key) {
  selectedScheduleDate=key;
  // Generated free_visit rows are only a marker of a flexible schedule,
  // not a planned shift. Show the employee only when there is actual attendance.
  const entries=scheduleCalendarEntries.filter(e=>e.work_date===key && !(e.status==="free_visit"&&e.source==="generated"));
  const actual=window.__scheduleActualByDay?.get(key)||[];
  const namesNode=$("scheduleCalendarDetails");
  $("scheduleSelectedDate").textContent=formatLongDate(parseLocalDate(key));
  const addButton='<div class="schedule-legend"><span><i class="plan-dot"></i> План</span><span><i class="fact-dot"></i> Факт</span><span><i class="warning-dot"></i> Не вышел</span></div><button type="button" class="primary-button schedule-add-button" id="addScheduleEntryBtn">＋ Добавить запись</button>';
  const actualByEmployee=new Map();actual.forEach(s=>{if(!actualByEmployee.has(s.employee_id))actualByEmployee.set(s.employee_id,[]);actualByEmployee.get(s.employee_id).push(s);});
  const actualMarkup=(id,entry)=>{
    const summary=summarizeActualShifts(actualByEmployee.get(id)||[]);
    if(!summary)return "";
    return '<small class="schedule-fact-line fact-ok">Факт · '+escapeHtml(actualSummaryText(summary))+'</small>';
  };
  if(!entries.length&&!actual.length){namesNode.innerHTML=addButton+'<div class="empty-state">На эту дату нет записей графика и NFC-отметок.</div>';bindScheduleEntryButtons();return;}
  const order={work:0,extra_work:1,free_visit:2,day_off:3,vacation:4,sick_leave:5};
  entries.sort((a,b)=>(order[a.status]??9)-(order[b.status]??9));
  const shown=new Set();
  const plannedHtml=entries.map(e=>{
    shown.add(e.employee_id);
    const profileName=window.__scheduleProfileNames?.[e.employee_id]||"Сотрудник";
    const time=e.planned_start?(String(e.planned_start).slice(0,5)+"–"+String(e.planned_end).slice(0,5)):"Без фиксированного времени";
    const hours=e.planned_hours!=null?" · "+Number(e.planned_hours).toLocaleString("ru-RU")+" ч":"";
    const planClass=e.planned_start?"schedule-plan-line":"schedule-plan-line flexible-plan";
    const planHtml='<small class="'+planClass+'">План · '+escapeHtml(time+hours)+'</small>';
    const summary=summarizeActualShifts(actualByEmployee.get(e.employee_id)||[]);
    const nameState=schedulePlanFactState(e,summary,key);
    const actualHtml=actualMarkup(e.employee_id,e);
    return '<div class="schedule-detail-row"><div><b class="schedule-person-name name-'+nameState+'">'+escapeHtml(profileName)+'</b>'+planHtml+actualHtml+(e.note?'<small>'+escapeHtml(e.note)+'</small>':'')+'</div><button type="button" class="secondary-button schedule-edit-button" data-edit-schedule="'+e.id+'">Изменить</button></div>';
  }).join("");
  const actualOnly=[...actualByEmployee.keys()].filter(id=>!shown.has(id)).map(id=>{
    const name=window.__scheduleProfileNames?.[id]||"Сотрудник";
    return '<div class="schedule-detail-row actual-only"><div><b class="schedule-person-name name-fact">'+escapeHtml(name)+'</b><small>Нет записи в плане</small>'+actualMarkup(id,null)+'</div></div>';
  }).join("");
  namesNode.innerHTML=addButton+plannedHtml+actualOnly;
  bindScheduleEntryButtons();
}
function bindScheduleEntryButtons(){
  $("addScheduleEntryBtn")?.addEventListener("click",()=>openScheduleEntryEditor(null,selectedScheduleDate));
  document.querySelectorAll("[data-edit-schedule]").forEach(button=>button.addEventListener("click",()=>{
    const entry=scheduleCalendarEntries.find(e=>e.id===button.dataset.editSchedule);
    if(entry) openScheduleEntryEditor(entry,entry.work_date);
  }));
}
function openScheduleEntryEditor(entry,date){
  editingScheduleEntryId=entry?.id||null;
  $("scheduleEntryTitle").textContent=entry?"Изменить запись графика":"Добавить запись графика";
  $("scheduleEntryId").value=entry?.id||"";
  $("scheduleEntryDate").value=date;
  $("scheduleEntryEmployee").innerHTML='<option value="">Выберите сотрудника</option>'+Object.entries(window.__scheduleProfileNames||{}).map(([id,name])=>'<option value="'+id+'">'+escapeHtml(name)+'</option>').join("");
  $("scheduleEntryEmployee").value=entry?.employee_id||"";
  $("scheduleEntryStatus").value=entry?.status||"work";
  $("scheduleEntryStart").value=entry?.planned_start?String(entry.planned_start).slice(0,5):"09:00";
  $("scheduleEntryEnd").value=entry?.planned_end?String(entry.planned_end).slice(0,5):"18:00";
  $("scheduleEntryBreak").value=entry?.break_minutes??60;
  $("scheduleEntryNote").value=entry?.note||"";
  $("scheduleEntryDeleteBtn").hidden=!entry;
  $("scheduleEntryModal").hidden=false;
  scheduleEntryStatusChanged();
}
function scheduleEntryStatusChanged(){
  const timed=["work","extra_work"].includes($("scheduleEntryStatus").value);
  $("scheduleEntryTimeFields").hidden=!timed;
  $("scheduleEntryStart").required=timed;
  $("scheduleEntryEnd").required=timed;
}
async function saveScheduleEntry(event){
  event.preventDefault();
  const employeeId=$("scheduleEntryEmployee").value, date=$("scheduleEntryDate").value, status=$("scheduleEntryStatus").value;
  const timed=["work","extra_work"].includes(status);
  const start=$("scheduleEntryStart").value, end=$("scheduleEntryEnd").value;
  if(!employeeId||!date){toast("Выберите сотрудника и дату.");return;}
  if(timed&&(!start||!end||end<=start)){toast("Проверьте время начала и окончания смены.");return;}
  const breakMinutes=timed?Number($("scheduleEntryBreak").value||0):0;
  const hours=timed?Math.max(0,(new Date("2000-01-01T"+end)-new Date("2000-01-01T"+start))/3600000-breakMinutes/60):null;
  const payload={employee_id:employeeId,work_date:date,status,planned_start:timed?start:null,planned_end:timed?end:null,break_minutes:breakMinutes,planned_hours:hours,note:$("scheduleEntryNote").value.trim()||null,source:"manual",updated_by:currentUser.id};
  const button=$("scheduleEntrySaveBtn");button.disabled=true;
  try{
    let result;
    if(editingScheduleEntryId) result=await db.from("pfc_schedule_entries").update(payload).eq("id",editingScheduleEntryId);
    else result=await db.from("pfc_schedule_entries").insert({...payload,created_by:currentUser.id});
    if(result.error)throw result.error;
    $("scheduleEntryModal").hidden=true;
    toast("Запись графика сохранена.");
    await refreshScheduleCalendar();
    renderScheduleDayDetails(date);
  }catch(error){toast(error.message||"Не удалось сохранить запись.");}
  finally{button.disabled=false;}
}
async function deleteScheduleEntry(){
  if(!editingScheduleEntryId||!confirm("Удалить эту запись из графика?"))return;
  try{
    const {error}=await db.from("pfc_schedule_entries").delete().eq("id",editingScheduleEntryId);
    if(error)throw error;
    const date=$("scheduleEntryDate").value;
    $("scheduleEntryModal").hidden=true;
    toast("Запись удалена.");
    await refreshScheduleCalendar();
    renderScheduleDayDetails(date);
  }catch(error){toast(error.message||"Не удалось удалить запись.");}
}
async function shiftScheduleCalendar(delta) {
  const unit=scheduleCalendarMode==="month"?"month":scheduleCalendarMode==="14days"?"day":"week";
  const amount=scheduleCalendarMode==="14days"?delta*14:delta;
  scheduleCalendarDate=new Date(scheduleCalendarDate);
  if(unit==="month") scheduleCalendarDate.setMonth(scheduleCalendarDate.getMonth()+amount);
  else scheduleCalendarDate.setDate(scheduleCalendarDate.getDate()+(unit==="week"?amount*7:amount));
  await refreshScheduleCalendar();
}

async function logout() {
  clearInterval(refreshTimer);
  await db.auth.signOut();
  currentUser = null;
  currentProfile = null;
  showView("loginView");
}
$("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  const identifier = $("loginIdentifier").value.trim();
  const password = $("password").value;
  if (!identifier || !password) return;
  const email = identifier.includes("@") ? identifier.toLowerCase() : identifier.toLowerCase() + "@employees.pfc.invalid";
  const button = $("loginBtn");
  button.disabled = true;
  button.textContent = "Входим…";
  $("loginHint").textContent = "";
  try {
    const {data,error} = await db.auth.signInWithPassword({email,password});
    if (error) throw error;
    await openAccount(data.user);
  } catch (error) {
    await db.auth.signOut().catch(() => {});
    currentUser = null;
    currentProfile = null;
    $("loginHint").textContent = error.message || "Не удалось войти.";
  } finally {
    button.disabled = false;
    button.textContent = "Войти";
  }
});
$("createEmployeeForm").addEventListener("submit",createEmployee);
$("setGeofenceLocationBtn").addEventListener("click",setGeofenceLocation);
$("editEmployeeForm").addEventListener("submit",saveEmployeeEdits);
$("cancelEmployeeEditBtn").addEventListener("click",() => $("editEmployeeModal").hidden = true);
$("cancelEmployeeEditBtn2").addEventListener("click",() => $("editEmployeeModal").hidden = true);
$("editEmployeeModal").addEventListener("click",event => { if (event.target === $("editEmployeeModal")) $("editEmployeeModal").hidden = true; });
$("closeHistoryBtn").addEventListener("click",() => $("historyModal").hidden = true);
$("employeeHistoryBtn").addEventListener("click",() => loadEmployeeHistory(currentProfile).catch(error => toast(error.message || "Не удалось загрузить историю.")));
$("employeeCalendarPrev").addEventListener("click",()=>employeeCalendarMove(-1));
$("employeeCalendarNext").addEventListener("click",()=>employeeCalendarMove(1));
$("employeeCalendarGrid").addEventListener("click",event=>{const day=event.target.closest("[data-employee-day]");if(day)renderEmployeeCalendarDetail(day.dataset.employeeDay);});
$("historyModal").addEventListener("click",event => { if (event.target === $("historyModal")) $("historyModal").hidden = true; });
$("historyContent").addEventListener("click",event => {
  if (event.target.closest("[data-add-manual-shift]")) { openManualShiftModal(); return; }
  const editButton = event.target.closest("[data-edit-manual-shift]");
  if (editButton) {
    const id = editButton.dataset.editManualShift;
    const allEvents = window.__ckudManualShifts || [];
    const shift = allEvents.find(item => item.manual_shift_id === id);
    if (shift) openManualShiftModal(shift);
    else toast("Не удалось открыть смену для изменения. Обновите табель.");
    return;
  }
  const deleteButton = event.target.closest("[data-delete-manual-shift]");
  if (deleteButton) deleteManualShift(deleteButton.dataset.deleteManualShift);
});
$("manualShiftForm").addEventListener("submit",saveManualShift);
$("cancelManualShiftBtn").addEventListener("click",() => $("manualShiftModal").hidden = true);
$("cancelManualShiftBtn2").addEventListener("click",() => $("manualShiftModal").hidden = true);
$("manualShiftModal").addEventListener("click",event => { if (event.target === $("manualShiftModal")) $("manualShiftModal").hidden = true; });
$("logoutBtn").addEventListener("click",logout);
$("refreshBtn").addEventListener("click",() => {
  const task = !$("scheduleCalendarSection").hidden ? refreshScheduleCalendar() : $("timesheetSection").hidden ? refreshManager() : refreshTimesheet();
  task.then(() => toast("Данные обновлены.")).catch(error => toast(error.message));
});
$("timesheetMonth").addEventListener("change",() => refreshTimesheet().catch(error => toast(error.message || "Не удалось сформировать табель.")));
$("exportTimesheetBtn").addEventListener("click",() => exportTimesheetExcel());
$("timesheetList").addEventListener("click",event => {
  const card = event.target.closest("[data-timesheet-employee]");
  if (!card) return;
  const profileId = card.dataset.timesheetEmployee;
  const monthValue = $("timesheetMonth").value;
  db.from("profiles").select("id,full_name,hourly_rate").eq("id",profileId).single()
    .then(({data,error}) => {
      if (error) throw error;
      return loadTimesheetEmployeeDetails(data,monthValue);
    })
    .catch(error => toast(error.message || "Не удалось загрузить смены сотрудника."));
});
$("closeEmployeeActionsBtn").addEventListener("click",() => $("employeeActionsModal").hidden = true);
$("employeeScheduleAction").addEventListener("click",() => openEmployeeSchedule(selectedEmployeeForActions));
$("schedulePatternType").addEventListener("change",scheduleTypeChanged);
$("scheduleForm").addEventListener("submit",saveEmployeeSchedule);
$("closeScheduleBtn").addEventListener("click",() => $("scheduleModal").hidden = true);
$("cancelScheduleBtn").addEventListener("click",() => $("scheduleModal").hidden = true);
$("scheduleModal").addEventListener("click",event => { if (event.target === $("scheduleModal")) $("scheduleModal").hidden = true; });
$("employeeActionsModal").addEventListener("click",event => { if (event.target === $("employeeActionsModal")) $("employeeActionsModal").hidden = true; });
$("employeeHistoryAction").addEventListener("click",() => {
  const profile = selectedEmployeeForActions;
  $("employeeActionsModal").hidden = true;
  if (profile) loadEmployeeHistory(profile).catch(error => toast(error.message || "Не удалось загрузить историю."));
});
$("employeeEditAction").addEventListener("click",() => {
  const profile = selectedEmployeeForActions;
  $("employeeActionsModal").hidden = true;
  if (!profile) return;
  $("editEmployeeId").value = profile.id;
  $("editEmployeeName").value = profile.full_name || "";
  $("editEmployeeUsername").value = profile.username || "";
  $("editEmployeeRate").value = Number(profile.hourly_rate || 0);
  $("editEmployeePassword").value = "";
  $("editEmployeePassword").placeholder = "Оставьте пустым без изменений";
  $("editEmployeeHint").textContent = "";
  $("editEmployeeModal").hidden = false;
});
$("employeeToggleAction").addEventListener("click",async () => {
  const profile = selectedEmployeeForActions;
  if (!profile) return;
  const isActive = profile.is_active;
  if (!confirm(isActive ? "Убрать сотрудника из активного списка? История отметок сохранится." : "Вернуть сотрудника в активный список?")) return;
  const button = $("employeeToggleAction");
  button.disabled = true;
  try {
    const {error} = await db.rpc("manager_set_employee_active",{p_employee_id:profile.id,p_is_active:!isActive});
    if (error) throw error;
    $("employeeActionsModal").hidden = true;
    toast(isActive ? "Сотрудник отключён. История сохранена." : "Сотрудник снова активен.");
    await refreshManager();
  } catch (error) {
    toast(error.message || "Не удалось изменить сотрудника.");
  } finally { button.disabled = false; }
});
document.querySelectorAll(".section-tab").forEach(button => button.addEventListener("click",() => {
  setSection(button.dataset.section);
  if (button.dataset.section === "scheduleCalendarSection") refreshScheduleCalendar().catch(error => toast(error.message || "Не удалось загрузить календарь."));
  if (button.dataset.section === "staffSection") loadGeofenceSettings();
  if (button.dataset.section === "timesheetSection") refreshTimesheet().catch(error => {
    $("timesheetList").innerHTML = '<div class="empty-state">Не удалось загрузить табель: '+escapeHtml(error.message)+'</div>';
  });
}));

$("scheduleCalendarPrev").addEventListener("click",()=>shiftScheduleCalendar(-1).catch(error=>toast(error.message)));
$("scheduleCalendarNext").addEventListener("click",()=>shiftScheduleCalendar(1).catch(error=>toast(error.message)));
$("scheduleCalendarToday").addEventListener("click",()=>{scheduleCalendarDate=new Date();refreshScheduleCalendar().catch(error=>toast(error.message));});
document.querySelectorAll("[data-calendar-mode]").forEach(button=>button.addEventListener("click",()=>{
  scheduleCalendarMode=button.dataset.calendarMode;
  document.querySelectorAll("[data-calendar-mode]").forEach(item=>item.classList.toggle("active",item===button));
  refreshScheduleCalendar().catch(error=>toast(error.message));
}));
$("scheduleEntryStatus").addEventListener("change",scheduleEntryStatusChanged);
$("scheduleEntryForm").addEventListener("submit",saveScheduleEntry);
$("scheduleEntryDeleteBtn").addEventListener("click",deleteScheduleEntry);
$("closeScheduleEntryBtn").addEventListener("click",()=>$("scheduleEntryModal").hidden=true);
$("cancelScheduleEntryBtn").addEventListener("click",()=>$("scheduleEntryModal").hidden=true);
$("scheduleEntryModal").addEventListener("click",event=>{if(event.target===$("scheduleEntryModal"))$("scheduleEntryModal").hidden=true;});
$("scheduleCalendarGrid").addEventListener("click",event=>{
  const cell=event.target.closest("[data-schedule-date]");
  if(!cell)return;
  renderScheduleDayDetails(cell.dataset.scheduleDate);
  refreshScheduleActualForDate(cell.dataset.scheduleDate).catch(error=>toast(error.message||"Не удалось загрузить NFC-отметки."));
  document.querySelectorAll(".schedule-day-cell").forEach(item=>item.classList.toggle("selected",item===cell));
});

setupPullToRefresh();
(async function init() {
  $("todayDate").textContent = formatLongDate();
  try {
    const {data:{session}} = await db.auth.getSession();
    if (session?.user) await openAccount(session.user);
    else showView("loginView");
  } catch (error) {
    console.error(error);
    showView("loginView");
    $("loginHint").textContent = error.message || "Не удалось восстановить сессию.";
  }
})();
