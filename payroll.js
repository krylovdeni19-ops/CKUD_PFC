function report(people,events,month,now=Date.now(),period='month'){
  const [y,m]=month.split('-').map(Number)
  const from=Date.UTC(y,m-1,period==='first'?14:period==='second'?28:1,-3)
  const to=period==='first'?Date.UTC(y,m-1,28,-3):Date.UTC(y,m,period==='second'?14:1,-3)
  return people.map(p=>{
    const shifts=[],warnings=[]
    let open=null,ms=0,pay=0
    for(const e of events.filter(e=>e.user_id===p.id).sort((a,b)=>Date.parse(a.occurred_at)-Date.parse(b.occurred_at))){
      const t=Date.parse(e.occurred_at)
      if(!Number.isFinite(t)||t>now){warnings.push('Проверьте время '+e.id);continue}
      if(e.event_type==='check_in'){
        if(open)warnings.push('Повторный вход '+e.occurred_at)
        else open=e
      }else if(e.event_type==='check_out'&&open){
        const start=Date.parse(open.occurred_at),duration=Math.min(t,to)-Math.max(start,from)
        if(duration>0){
          const rate=Number(open.rate??p.hourly_rate)
          if(!Number.isFinite(rate)||rate<0)throw Error('Проверьте ставку')
          const amount=duration/3600000*rate
          ms+=duration;pay+=amount
          shifts.push({start,end:t,duration,rate,amount,id:open.id,out:e.id})
        }
        open=null
      }else warnings.push('Нет парной отметки '+e.occurred_at)
    }
    return {id:p.id,name:p.full_name,active:p.is_active,rate:p.hourly_rate,open:open?.occurred_at,ms,pay:Math.round(pay*100)/100,shifts,warnings}
  })
}
if(typeof module!=='undefined')module.exports=report
