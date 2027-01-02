function example(){
 const now=Date.now(),day=86400000,today=Math.floor((now+10800000)/day)*day-10800000
 const profiles=['Алексей Волков','Анна Морозова','Дмитрий Орлов','Елена Белова','Илья Соколов','Мария Лебедева','Никита Петров','Ольга Синицына'].map((full_name,i)=>({id:String(i),role:i?'employee':'manager',is_active:true,full_name,hourly_rate:[0,450,400,500,350,400,450,500][i]}))
 let attendance_events=[],pfc_schedule_entries=[]
 for(let i=1;i<=7;i++)for(let d=-65;d<=29;d++){
  const t=today+d*day
  if(d!==0&&(d+i*3+100)%7<2||d===0&&i>6)continue
  const mark=x=>new Date(x).toISOString()
  const start=d===0?now-(i<5?310-i*41:480)*60000:t+(8+i%3)*3600000
  const end=d===0?now-25*60000:start+(430+(i*49+d*9+700)%110)*60000
  const hm=x=>mark(x+10800000).slice(11,16)
  pfc_schedule_entries.push({employee_id:String(i),work_date:mark(t+10800000).slice(0,10),status:'work',planned_start:hm(start),planned_end:hm(start+28800000),planned_hours:8})
  if(d>0||d===0&&i===6)continue
  for(const [j,x] of [start,end].entries()){
   if(d===0&&j&&i<5)continue
   attendance_events.push({id:crypto.randomUUID(),user_id:String(i),occurred_at:mark(x),rate:profiles[i].hourly_rate,event_type:j?'check_out':'check_in'})
  }
 }
 return {profiles,attendance_events,pfc_schedule_entries,audit:[]}
}
window.sandbox=async b=>{
 let db=JSON.parse(localStorage.getItem('pfc.clean.v1')||'null')||{profiles:[{id:'0',role:'manager',is_active:true,full_name:'Руководитель'}],audit:[],attendance_events:[],pfc_schedule_entries:[]}
 if(b.action==='empty'){db={profiles:[db.profiles[0]],audit:[],attendance_events:[],pfc_schedule_entries:[]};localStorage.role='boss';b.action='view'}
 if(b.action==='reset'){db=example();b.action='view'}
 if(b.action==='switch'){localStorage.role=localStorage.role==='staff'?'boss':'staff';b.action='view'}
 if(!db.profiles[1])localStorage.role='boss'
 const out=runOffice(db,db.profiles[localStorage.role==='staff'?1:0],b)
 localStorage.setItem('pfc.clean.v1',JSON.stringify(db))
 return {...out.result,demo:true}
}
