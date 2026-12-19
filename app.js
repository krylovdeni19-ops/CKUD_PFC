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
    db.from("profiles").select("id, full_name, role, is_active").eq("role", "employee").order("full_name"),
    db.from("attendance_events").select("id, user_id, event_type, occurred_at").gte("occurred_at", start).lt("occurred_at", end).order("occurred_at", { ascending: true })
  ]);
  if (profilesResult.error) throw profilesResult.error;
  if (eventsResult.error) throw eventsResult.error;
  allEmployeeProfiles = profilesResult.data || [];
  managerProfiles = allEmployeeProfiles.filter(p => p.is_active);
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
  show("managerView");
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
  const start = new Date(startDate.getTime() - 86400000).toISOString();
  const end = endDate.toISOString();
  const { data, error } = await db.from("attendance_events")
    .select("id, user_id, event_type, occurred_at")
    .gte("occurred_at", start).lt("occurred_at", end)
    .order("occurred_at", { ascending: true });
  if (error) throw error;
  reportEvents = data || [];
  const inRange = reportEvents.filter(e => e.occurred_at >= startDate.toISOString() && e.occurred_at < end);
  managerEvents = inRange;
  const names = new Map(reportProfiles.map(p => [p.id, p.full_name]));
  const totals = new Map(reportProfiles.map(p => [p.id, { minutes: 0, open: false, lastIn: null, shifts: 0 }]));
  for (const e of reportEvents) {
    const t = totals.get(e.user_id);
    if (!t) continue;
    if (e.event_type === "check_in") { t.open = true; t.lastIn = new Date(e.occurred_at); }
    else if (t.open && t.lastIn) {
      const mins = Math.max(0, Math.round((new Date(e.occurred_at) - t.lastIn) / 60000));
      t.minutes += mins; t.shifts += 1; t.open = false; t.lastIn = null;
    }
  }
  reportTotals = totals;
  const fmt = mins => Math.floor(mins/60) + " ч " + (mins%60) + " мин";
  $("reportSummary").textContent = fromValue === toValue ? "За " + fromValue : "За период " + fromValue + " — " + toValue;
  $("reportList").innerHTML = reportProfiles.length ? reportProfiles.map(p => {
    const t = totals.get(p.id);
    return `<div class="staff-row"><div><b>${escapeHtml(p.full_name)}</b><small>${t.shifts} завершённых смен</small></div><span class="staff-status">${fmt(t.minutes)}${t.open ? " · смена открыта" : ""}</span></div>`;
  }).join("") : '<div class="empty">Нет сотрудников</div>';
}
function renderEmployeeAdmin() {
  const host = $("employeeAdminList");
  if (!allEmployeeProfiles.length) {
    host.innerHTML = '<div class="empty">Сотрудников пока нет</div>';
    return;
  }
  host.innerHTML = allEmployeeProfiles.map(p => `
    <div class="staff-row">
      <div><b>${escapeHtml(p.full_name)}</b><small>${p.is_active ? "Активен" : "Отключён"}</small></div>
      <button class="secondary employee-toggle" data-id="${p.id}" data-active="${p.is_active ? "1" : "0"}">${p.is_active ? "Отключить" : "Включить"}</button>
    </div>`).join("");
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
  const email = $("newEmployeeEmail").value.trim();
  const password = $("newEmployeePassword").value;
  if (!fullName || !email || password.length < 8) {
    toast("Укажите ФИО, email и пароль не короче 8 символов.");
    return;
  }
  const button = $("createEmployeeBtn");
  button.disabled = true;
  button.textContent = "Создаём…";
  try {
    const { data: sessionData } = await db.auth.getSession();
    const { data, error } = await db.functions.invoke("create-employee", {
      body: { full_name: fullName, email, password },
      headers: { Authorization: "Bearer " + sessionData.session.access_token }
    });
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    $("newEmployeeName").value = "";
    $("newEmployeeEmail").value = "";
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
  const email = $("email").value.trim();
  const password = $("password").value;
  if (!email || !password) return toast("Введите электронную почту и пароль.");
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
$("createEmployeeBtn").addEventListener("click", createEmployee);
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
