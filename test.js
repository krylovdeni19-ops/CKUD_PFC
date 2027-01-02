const assert=require('node:assert/strict'),report=require('./payroll')
const p=[{id:'a',hourly_rate:500}]
const mark=(time,exit=false)=>({user_id:'a',event_type:exit?'check_out':'check_in',occurred_at:'2026-'+time+':00+03:00',rate:400})
const a=mark('01-31T22:00'),b=mark('02-01T04:30',true)
const calc=(events,month='2026-02')=>report(p,events,month,Date.UTC(2026,3))[0]
assert.equal(calc([b,a]).pay,1800)
assert.equal(calc([a,b],'2026-01').pay,800)
assert.equal(calc([a,a,b]).warnings.length,1)
assert.equal(calc([a,a,b]).pay,1800)
assert.equal(calc([a]).pay,0)
assert.equal(calc([a]).open,a.occurred_at)
assert.equal(calc([b]).warnings.length,1)
assert.equal(calc([a,b,mark('02-01T12:00'),mark('02-01T13:00',true)]).pay,2200)
const payment=(period,month='2026-01')=>report(p,[mark('01-27T22:00'),mark('01-28T04:30',true),mark('02-13T23:00'),mark('02-14T01:00',true)],month,Date.UTC(2026,3),period)[0].pay
assert.equal(payment('first'),800)
assert.equal(payment('second'),2200)
assert.equal(payment('first','2026-02'),400)
