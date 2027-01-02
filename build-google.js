const fs=require('node:fs'),read=p=>fs.readFileSync(p,'utf8')
fs.mkdirSync('google',{recursive:true})
const src=read('store.js').split('let auth')[0]+read('payroll.js').split('if(typeof module')[0]+read('engine.js').split('if(typeof module')[0].replace('globalThis.crypto.randomUUID()','Utilities.getUuid()')+read('apps-script.gs')
fs.writeFileSync('google/Code.gs',src)
const endpoint=process.argv[2]
if(!endpoint)process.exit(0)
if(!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint))throw Error('Invalid URL')
const client=`let loginData
async function googleApi(payload){
 if(payload.action==='logout'){loginData=null;return {}}
 const account=payload.action==='login'?{authUser:payload.username,authCode:payload.password}:loginData
 if(!account)return {login:true}
 const response=await fetch('${endpoint}',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({...payload,...account})})
 const result=await response.json()
 if(!result.error)loginData=account
 return result
}
`
for(const path of ['logo.svg','ui.css','payroll.js','engine.js','icons.js','excel.js','LICENSE-icons.txt','app.webmanifest'])fs.copyFileSync(path,'google/'+path)
fs.writeFileSync('google/index.html',read('index.html'))
fs.writeFileSync('google/ui.js',client+read('ui.js').replace(/await \(await fetch\('\/api'.*?\.json\(\)/,'await googleApi(req)').replace("location.replace('/')","location.replace('./')").replace(/if\(!demo&&'serviceWorker'.*\n/,''))
