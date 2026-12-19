// ДЕМО-РЕЖИМ. Подключение Supabase добавляется после получения параметров проекта.
const demoStaff=[
 {name:"Алексей Иванов",time:"08:57",state:"На работе",kind:"on"},
 {name:"Мария Петрова",time:"09:04",state:"На работе",kind:"on"},
 {name:"Дмитрий Смирнов",time:"09:26",state:"Опоздание",kind:"late"},
 {name:"Ольга Соколова",time:"17:02",state:"Смена закрыта",kind:""},
 {name:"Иван Кузнецов",time:"—",state:"Нет отметки",kind:""}
];
const $=id=>document.getElementById(id);
function toast(msg){const t=$("toast");t.textContent=msg;t.classList.add("show");setTimeout(()=>t.classList.remove("show"),2600)}
function show(view){["loginView","employeeView","managerView"].forEach(id=>$(id).hidden=id!==view);$("bottomNav").hidden=view==="loginView";document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.view===view))}
function renderManager(){
 $("todayLabel").textContent=new Intl.DateTimeFormat("ru-RU",{weekday:"long",day:"numeric",month:"long"}).format(new Date());
 $("workingCount").textContent=demoStaff.filter(x=>x.kind==="on"||x.kind==="late").length;
 $("missingCount").textContent=demoStaff.filter(x=>x.state==="Нет отметки").length;
 $("finishedCount").textContent=demoStaff.filter(x=>x.state==="Смена закрыта").length;
 $("staffList").innerHTML=demoStaff.map(x=>`<div class="staff-row"><div><b>${x.name}</b><small>${x.state==="Нет отметки"?"Отметка отсутствует":(x.state==="Смена закрыта"?"Уход":"Приход")+" · "+x.time}</small></div><span class="staff-status ${x.kind}">${x.state}</span></div>`).join("");
}
function csv(){const rows=[["Сотрудник","Время","Статус"],...demoStaff.map(x=>[x.name,x.time,x.state])];const content="\\uFEFF"+rows.map(r=>r.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(";")).join("\\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([content],{type:"text/csv;charset=utf-8"}));a.download="attendance-demo.csv";a.click();URL.revokeObjectURL(a.href)}
$("loginBtn").addEventListener("click",()=>{show("employeeView");toast("Демо-вход выполнен")});
$("logoutBtn").addEventListener("click",()=>show("loginView"));
$("managerLogout").addEventListener("click",()=>show("loginView"));
$("profileBtn").addEventListener("click",()=>toast("Профиль сотрудника"));
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>{if(b.dataset.view==="managerView")renderManager();show(b.dataset.view)}));
$("exportBtn").addEventListener("click",csv);
const params=new URLSearchParams(location.search);
if(params.get("action")==="check-in")toast("Открыта ссылка NFC: ПРИХОД. Авторизация и серверная проверка будут подключены на следующем этапе.");
if(params.get("action")==="check-out")toast("Открыта ссылка NFC: УХОД. Авторизация и серверная проверка будут подключены на следующем этапе.");
