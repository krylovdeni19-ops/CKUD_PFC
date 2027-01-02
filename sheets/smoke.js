const assert=require('node:assert/strict')
let cookie=''
async function api(action,username,props={}){
 const r=await fetch('http://127.0.0.1:8080/api',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({month:'2026-12',action,username,password:'demo',...props})})
 cookie=r.headers.get('set-cookie')?.split(';')[0]||cookie
 return r.json()
}
;(async()=>{
 assert.equal((await api('login','manager')).rows.length,2)
 assert.equal((await api('rate',null,{id:'employee',rate:550,reason:'test'})).rows[0].rate,550)
 assert.equal((await api('manual',null,{id:'employee',start:'2026-12-01T10:00',end:'2026-12-01T14:00',reason:'test'})).rows[0].pay,2200)
 await api('logout')
 assert.equal((await api('login','employee')).rows.length,1)
 assert.ok((await api('rate',null,{id:'employee',rate:10,reason:'test'})).error)
 const results=await Promise.all([api('check-in'),api('check-in')])
 assert.equal(results.filter(x=>x.error).length,1)
 assert.equal((await api('check-out')).message,'Уход записан')
 console.log('OK')
})()
