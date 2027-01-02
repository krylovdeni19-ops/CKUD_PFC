const fs=require('node:fs'),crypto=require('node:crypto')
const path=process.env.AUTH_FILE,username=process.argv[2]?.trim().toLowerCase()
const password=fs.readFileSync(0,'utf8').replace(/\r?\n$/,'')
if(!username||password.length<12||!path)throw Error('Specify AUTH_FILE, username and at least 12 characters on stdin')
const accounts=fs.existsSync(path)?JSON.parse(fs.readFileSync(path,'utf8')):[]
const salt=crypto.randomBytes(24).toString('hex')
const hash=crypto.scryptSync(password,salt,64).toString('hex')
fs.writeFileSync(path+'.new',JSON.stringify([...accounts.filter(a=>a.username!==username),{username,salt,hash}]),{mode:0o600,flag:'wx'})
fs.renameSync(path+'.new',path)
