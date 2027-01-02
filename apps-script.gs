function setupPfc(){
 const book=SpreadsheetApp.getActiveSpreadsheet()
 const props=PropertiesService.getScriptProperties()
 if(!book||props.getProperty('SHEET_ID'))throw Error('Проверьте привязку и настройки проекта')
 for(const k of keys){
  if(book.getSheetByName(k).getRange(1,1,1,columns(k).length).getValues()[0].join(' ')!==schema[k])throw Error(k)
 }
 if(book.getSheetByName('profiles').getLastRow()===1)book.getSheetByName('profiles').appendRow([Utilities.getUuid(),'Руководитель','manager','manager',true,0])
 props.setProperty('SHEET_ID',book.getId())
}
function onOpen(){
 SpreadsheetApp.getUi().createMenu('ПФЦ').addItem('Создать или сменить код входа','issuePfcCode').addToUi()
}
function hashCode_(s){
 return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,s,Utilities.Charset.UTF_8))
}
function issuePfcCode(){
 const ui=SpreadsheetApp.getUi(),result=ui.prompt('Логин из profiles. Новый код отменит предыдущий.',ui.ButtonSet.OK_CANCEL)
 if(result.getSelectedButton()!==ui.Button.OK)return
 const name=result.getResponseText().trim().toLowerCase()
 if(!name||!SpreadsheetApp.getActiveSpreadsheet().getSheetByName('profiles').getDataRange().getValues().slice(1).some(r=>r[2]===name&&r[4]===true))throw Error('Нет активного профиля')
 const code=Utilities.getUuid()+Utilities.getUuid()
 PropertiesService.getScriptProperties().setProperty('login:'+name,hashCode_(code))
 ui.alert('Сохраните код в менеджере паролей. Повторно его посмотреть нельзя.\n'+code)
}
function doPost(e){
 const reply=x=>ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON)
 const lock=LockService.getScriptLock()
 try{
  if(e.postData.contents.length>12000)return reply({error:'Слишком большой запрос'})
  const b=JSON.parse(e.postData.contents),p=PropertiesService.getScriptProperties()
  const name=String(b.authUser||'').trim().toLowerCase()
  if(!b.authCode||hashCode_(String(b.authCode))!==p.getProperty('login:'+name))return reply({error:'Проверьте логин и код'})
  if(!/^20\d\d-(0[1-9]|1[012])$/.test(b.month)||!['first','second','month'].includes(b.period))return reply({error:'Проверьте период'})
  if(!lock.tryLock(10000))return reply({error:'Повторите через минуту'})
  const id=p.getProperty('SHEET_ID')
  const ranges=Sheets.Spreadsheets.Values.batchGet(id,{ranges:keys.map(k=>k+'!A:Z'),valueRenderOption:'UNFORMATTED_VALUE'}).valueRanges
  const db={}
  keys.forEach((k,i)=>{
   const [header,...rows]=ranges[i].values
   if(header.join(' ')!==schema[k])throw Error(k)
   db[k]=rows.map(r=>Object.fromEntries(columns(k).map((field,j)=>[field,r[j]??null])))
  })
  const me=db.profiles.find(r=>r.username===name&&r.is_active===true)
  if(!me)return reply({error:'Профиль недоступен'})
  if(['check-in','check-out'].includes(b.action)){
   const a=p.getProperty('LAT'),o=p.getProperty('LON'),radius=Number(p.getProperty('RADIUS')||100)
   const {lat,lon,accuracy}=b,rad=Math.PI/180
   const h=Math.sin((lat-a)*rad/2)**2+Math.cos(lat*rad)*Math.cos(a*rad)*Math.sin((lon-o)*rad/2)**2
   if(!(a&&o&&[lat,lon,accuracy,radius].every(Number.isFinite)&&Math.abs(lat)<=90&&Math.abs(lon)<=180&&accuracy>0&&accuracy<=100&&12742000*Math.asin(Math.sqrt(h))<=radius))return reply({error:'Проверьте геозону и точность GPS'})
  }
  const {changes,result}=runOffice(db,me,b)
  if(changes.length)Sheets.Spreadsheets.Values.batchUpdate({valueInputOption:'RAW',data:changes.map(([k,i,items])=>({range:k+'!A'+(i+2),values:items.map(x=>row(k,x))}))},id)
  return reply(result)
 }catch(err){return reply({error:err.public?err.message:'Ошибка подключения. Сверьте историю перед повтором.'})}
 finally{if(lock.hasLock())lock.releaseLock()}
}
