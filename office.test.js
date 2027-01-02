const assert=require('node:assert/strict'),run=require('./engine')
const me={role:'manager',id:'m'},staff={role:'employee',id:'s',hourly_rate:300,is_active:true}
const db={profiles:[me,staff],audit:[],attendance_events:[],pfc_schedule_entries:[]}
const op=(action,params={},user=me)=>run(db,user,{action,month:'2026-11',period:'first',id:'s',reason:'test',requestId:crypto.randomUUID(),...params},Date.UTC(2026,11,1)).result.rows[0]
const shift={start:'2026-11-16T10:00',end:'2026-11-16T14:00'}
assert.equal(op('manual',shift).pay,1200)
assert.throws(()=>op('manual',shift))
const id=op('view').shifts[0].id
assert.equal(op('correct',{...shift,end:'2026-11-16T15:00',shift:id}).pay,1500)
assert.equal(op('rate',{rate:400}).pay,1500)
const x={requestId:crypto.randomUUID(),amount:200}
assert.equal(op('bonus',x).due,1700)
assert.throws(()=>op('bonus',x))
assert.throws(()=>op('payment',{amount:2000}))
assert.equal(op('payment',{amount:500}).due,1200)
assert.throws(()=>op('lock',{},staff))
assert.equal(op('lock').locked,true)
assert.throws(()=>op('correct',{...shift,shift:id}))
assert.throws(()=>op('bonus',{amount:1}))
assert.equal(op('payment',{amount:1200}).due,0)
assert.throws(()=>op('payment',{amount:1},staff))
assert.equal(op('view',{},staff).paid,1700)
console.log('Ledger OK')
const target=db.audit.map(x=>JSON.parse(x.after)).find(x=>x.entry==='payment').requestId
assert.throws(()=>op('reverse',{target},staff))
assert.equal(op('reverse',{target}).due,500)
assert.throws(()=>op('reverse',{target}))
assert.equal(op('view',{},staff).paid,1200)
const person={full_name:'Тестовый сотрудник',username:'sample',rate:350}
assert.throws(()=>op('create',person,staff))
op('create',person)
assert.equal(db.profiles.length,3)
assert.throws(()=>op('create',person))
console.log('Reversal and profiles OK')
