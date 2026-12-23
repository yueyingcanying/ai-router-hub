const {app,BrowserWindow,ipcMain:ipc,Menu,Tray,globalShortcut,safeStorage,dialog,Notification}=require('electron')
const {DatabaseSync}=require('node:sqlite')
const path=require('node:path'),fs=require('node:fs'),{spawn}=require('node:child_process')
const root=__dirname.endsWith('.asar')?path.dirname(__dirname):__dirname
const smoke=process.argv.includes('--smoke')
if(smoke)app.setPath('userData',fs.mkdtempSync(path.join(app.getPath('temp'),'router-test-')))
let vault,hub,tray,db,host,closing=false,seq=0,removed,dispatch
const windows=new Map(), pending=new Map(), scopes={}, jobs=new Map()
function show(){if(hub.isMinimized())hub.restore();hub.show();hub.focus()}
function store(op,arg){
 if(op==='get')return Object.fromEntries([arg].flat().flatMap(k=>{
 const row=db.prepare('SELECT v FROM kv WHERE k=?').get(k)
 return row?[[k,JSON.parse(safeStorage.decryptString(Buffer.from(row.v)))]]:[]
 }))
 if(op==='remove')return db.prepare('DELETE FROM kv WHERE k=?').run(arg)
 db.exec('BEGIN')
 try{
 if(arg.conversations) vault.sync(arg.conversations,arg.attachmentBytes)
 delete arg.attachmentBytes
 for(const [k,v] of Object.entries(arg))db.prepare('INSERT OR REPLACE INTO kv VALUES (?,?)').run(k,safeStorage.encryptString(JSON.stringify(v)))
 db.exec('COMMIT')
 }catch(e){db.exec('ROLLBACK');throw e}
}
function native(payload){
 if(!host){
 const child=host=spawn(path.join(root,'runtime/python.exe'),['-E','-s','-B',path.join(root,'bridge/native_host.py')],{windowsHide:true,cwd:root})
 let buf=Buffer.alloc(0)
 child.stdout.on('data',b=>{
 buf=Buffer.concat([buf,b])
 while(buf.length>=4 && buf.length>=4+buf.readUInt32LE()){
 const end=4+buf.readUInt32LE()
 const reply=JSON.parse(buf.subarray(4,end));buf=buf.subarray(end)
 jobs.get(reply.id)?.(reply)
 }
 })
 child.stderr.on('data',b=>console.error(String(b)))
 child.stdin.on('error',()=>{})
 child.on('error',console.error)
 child.on('close',()=>{host=null;for(const fn of jobs.values())fn({ok:false,error:'本地服务退出'})})
 }
 return new Promise(resolve=>{
 const id=++seq,data=Buffer.from(JSON.stringify({...payload,id})),head=Buffer.alloc(4)
 head.writeUInt32LE(data.length)
 const timer=setTimeout(()=>jobs.get(id)?.({ok:false,error:'本地服务超时'}),180000)
 jobs.set(id,r=>{clearTimeout(timer);jobs.delete(id);resolve(r)})
 host.stdin.write(Buffer.concat([head,data]))
 })
}
function tab(w){return {id:w.id,windowId:w.id,url:w.webContents.getURL()||w.origin+'/',status:w.webContents.isLoading()?'loading':'complete'}}
const tabs={
 onRemoved:{addListener:f=>removed=f},
 query:async({url})=>Array.from(windows.values()).filter(w=>w.origin===new URL(url).origin).map(tab),
 get:async id=>tab(windows.get(id)),
 update:async(id,opt)=>{if(opt.active)windows.get(id).show()},
 reload:async id=>windows.get(id).reload(),
 async create({url,active}){
 const {origin,hostname}=new URL(url)
 const w=new BrowserWindow({width:1050,height:820,show:!!active,autoHideMenuBar:true,webPreferences:{partition:'persist:'+hostname,preload:path.join(__dirname,'provider.cjs'),sandbox:true,contextIsolation:true,backgroundThrottling:true}})
 w.origin=origin
 w.webContents.on('did-start-navigation',(_,__,inPlace,mainFrame)=>{if(mainFrame&&!inPlace)w.sendAttempt=null})
 w.on('hide',()=>w.webContents.setBackgroundThrottling(true))
 w.webContents.on('did-finish-load',()=>{
 if(w.webContents.getURL().startsWith(origin+'/'))w.webContents.insertCSS('article[data-testid^="conversation-turn-"]:nth-last-of-type(n+6),model-response:nth-last-of-type(n+6){content-visibility:auto;contain-intrinsic-size:auto 400px}').catch(()=>{})
 })
 const id=w.id
 windows.set(id,w)
 w.on('closed',()=>{windows.delete(id);removed(id)})
 w.webContents.setWindowOpenHandler(({url})=>({action:url.startsWith('https://')?'allow':'deny',overrideBrowserWindowOptions:{webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}}}))
 w.loadURL(url).catch(console.error)
 return tab(w)
 },
 sendMessage(id,msg){
 return new Promise((resolve,reject)=>{
 const w=windows.get(id),wc=w.webContents
 if(new URL(wc.getURL()).origin!==w.origin)throw Error('请先完成登录')
 if(msg.type==='SEND_PROMPT'){wc.setBackgroundThrottling(false);if(w.sendAttempt?.id!==msg.requestId)w.sendAttempt={id:msg.requestId,clicked:false}}
 if(msg.type==='STOP_WATCH'){wc.setBackgroundThrottling(true);if(!msg.requestId||w.sendAttempt?.id===msg.requestId)w.sendAttempt=null}
 const key=++seq
 const t=setTimeout(()=>{pending.delete(key);reject(Error('网页响应超时'))},msg.type==='PING_STATUS'?1500:30000)
 pending.set(key,{wc,finish:r=>{clearTimeout(t);pending.delete(key);resolve(r)}})
 wc.send('request',key,msg)
 })
 }
}
function provider(e){
 const w=BrowserWindow.fromWebContents(e.sender)
 return w&&windows.has(w.id)&&e.senderFrame===e.sender.mainFrame&&new URL(e.senderFrame.url).origin===w.origin
}
ipc.on('answer',(e,id,r)=>{const p=pending.get(id);if(p?.wc===e.sender&&provider(e))p.finish(r)})
ipc.handle('provider-click-send',async(e,point)=>{
 if(!provider(e))throw Error('访问被拒绝');
 const w=BrowserWindow.fromWebContents(e.sender), attempt=w.sendAttempt;
 const [width,height]=w.getContentSize(), zoom=e.sender.getZoomFactor();
 if(!attempt||attempt.clicked||attempt.id!==point?.requestId||
    !Number.isFinite(point.x)||!Number.isFinite(point.y)||point.x<0||point.y<0||
    point.x>=width/zoom||point.y>=height/zoom)throw Error('发送请求或坐标无效');
 attempt.clicked=true;
 await require('./send-click.cjs').clickWebContents(e.sender,point,()=>!w.isDestroyed()&&w.sendAttempt===attempt&&provider(e));
 return {ok:true};
})
ipc.handle('stream',(e,msg)=>{
 if(provider(e)&&['STREAM_CHUNK','STREAM_ERROR'].includes(msg.type)){if(msg.done||msg.type==='STREAM_ERROR'){e.sender.setBackgroundThrottling(true);const w=BrowserWindow.fromWebContents(e.sender);if(w.sendAttempt?.id===msg.requestId)w.sendAttempt=null}hub.webContents.send('chunk',msg)}
})
function trusted(name,fn){ipc.handle(name,(e,...args)=>{
 if(e.sender!==hub.webContents||e.senderFrame!==hub.webContents.mainFrame)throw Error('访问被拒绝')
 return fn(...args)
})}
trusted('storage',store)

let updateBusy=false;
trusted('check-update',async()=>{
 if(updateBusy)throw Error('更新检查正在进行');
 updateBusy=true;
 try{
  const updater=require('./updater.cjs'), shell=require('electron').shell;
  const current=app.getVersion(), update=await updater.fetchReleases(current);
  if(!update){await dialog.showMessageBox(hub,{type:'info',title:'检查更新',message:'当前版本 '+current+' 已是可用最新版本。'});return {status:'current'};}
  if(!update.assets.length){await dialog.showMessageBox(hub,{type:'warning',title:'检查更新',message:'发现 '+update.version.text+'，但发布包缺少完整 SHA256 或有效资源。请稍后再试。'});return {status:'unavailable'};}
  const choices=update.assets.slice().sort((a,b)=>Number(b.kind===(process.env.PORTABLE_EXECUTABLE_FILE?'portable':'setup'))-Number(a.kind===(process.env.PORTABLE_EXECUTABLE_FILE?'portable':'setup')));
  const {response}=await dialog.showMessageBox(hub,{type:'info',title:'发现新版本',message:'AI Router Hub '+update.version.text,detail:'当前 '+current+'。只从官方 GitHub 发布下载；下载后检查 SHA256。当前发布版可能未签名。',buttons:[...choices.map(a=>(a.kind==='setup'?'下载安装版':'下载便携版')+'（'+Math.round(a.size/1024/1024)+' MiB）'),'暂不更新'],defaultId:choices.length,cancelId:choices.length});
  const asset=choices[response];if(!asset)return {status:'cancelled'};
  const file=await updater.downloadAsset(asset,app.getPath('downloads'));
  if(asset.kind==='portable'){
    await dialog.showMessageBox(hub,{type:'info',title:'下载校验成功',message:'便携版已下载并通过 SHA256 校验。',detail:'请正常退出当前客户端，再用新 EXE 替换旧版。浏览记录与配置不会因替换 EXE 自动清除。'});
    shell.showItemInFolder(file);return {status:'downloaded'};
  }
  const next=await dialog.showMessageBox(hub,{type:'question',title:'安装更新',message:'安装版 SHA256 校验成功。',detail:'安装包可能未签名。关闭 Hub 后启动安装向导，由你确认安装位置。请确保所有任务已结束、必要数据已备份。',buttons:['退出 Hub 并打开安装器','仅打开下载文件夹','稍后'],defaultId:2,cancelId:2});
  if(next.response===1){shell.showItemInFolder(file);return {status:'downloaded'};}
  if(next.response!==0)return {status:'downloaded'};
  if(jobs.size||pending.size){shell.showItemInFolder(file);return {status:'busy'};}
  await updater.verifyFile(file,asset);
  // Spawn only the exact verified installer selected in the trusted native dialog.
  const child=spawn(file,[],{detached:true,stdio:'ignore',windowsHide:false});
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  child.unref();app.quit();return {status:'installing'};
 }finally{updateBusy=false;}
})

trusted('attachment-read',ref=>vault.read(ref))
trusted('finished',()=>{
 if(!hub.isFocused())new Notification({title:'AI Router Hub',body:'本轮生成已结束'}).show()
})
trusted('archive',async op=>{
 if(op==='save'){
 const {filePath}=await dialog.showSaveDialog(hub,{defaultPath:'Router-'+Date.now()+'.hub'})
 if(!filePath)return
 const data=store('get',db.prepare('SELECT k FROM kv').all().map(x=>x.k))
 fs.writeFileSync(filePath,safeStorage.encryptString(JSON.stringify(data)))
 return
 }
 const {filePaths}=await dialog.showOpenDialog(hub,{filters:[{name:'AI Router Hub',extensions:['hub','json']}]})
 if(!filePaths.length)return false
 const bytes=fs.readFileSync(filePaths[0])
 const data=JSON.parse(filePaths[0].endsWith('.hub')?safeStorage.decryptString(bytes):bytes.toString())
 if(!Array.isArray(data.conversations)||!data.conversations.every(c=>typeof c.id==='string'&&Array.isArray(c.messages)))throw Error('无法识别会话')
 store('set',{conversations:data.conversations,activeConvId:data.activeConvId||data.conversations[0]?.id||null,settings:data.settings||{},notionTokenDPAPI:data.notionTokenDPAPI||null,toggles:{}})
 return true
})
trusted('hub',msg=>new Promise(resolve=>dispatch(msg,{url:'chrome-extension://desktop/'},resolve)))
trusted('notion',async(url,opts)=>{
 if(!url.startsWith('https://api.notion.com/v1/'))throw Error('无效地址')
 const r=await fetch(url,{...opts,redirect:'error',signal:AbortSignal.timeout(10000)})
 return {text:await r.text(),status:r.status,headers:Object.fromEntries(r.headers)}
})
async function start(){
 const register=(await import('./background.js')).default
 register({tabs,windows:{update:async id=>windows.get(id)?.show()},runtime:{id:'desktop',onMessage:{addListener:f=>dispatch=f}},storage:{session:{get:async()=>scopes,set:async o=>Object.assign(scopes,o),remove:k=>delete scopes[k]}}},native,m=>hub.webContents.send('chunk',m))
 db=new DatabaseSync(path.join(app.getPath('userData'),'hub.sqlite'))
 db.exec('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v BLOB)')
 vault=require('./vault.cjs')(db,safeStorage)
 const icon=path.join(__dirname,'hub.ico')
 hub=new BrowserWindow({width:1340,height:900,...store('get','bounds').bounds,minWidth:780,minHeight:550,show:!smoke,icon,webPreferences:{additionalArguments:smoke?['--stress-test']:[],preload:path.join(__dirname,'preload.cjs'),contextIsolation:true,sandbox:true}})
 hub.webContents.on('will-navigate',e=>e.preventDefault())
 hub.webContents.setWindowOpenHandler(()=>({action:'deny'}))
 hub.on('close',e=>{store('set',{bounds:hub.getNormalBounds()});if(!closing){e.preventDefault();hub.hide()}})
 Menu.setApplicationMenu(null)
 if(!smoke){
 tray=new Tray(icon);tray.setToolTip('AI Router Hub');tray.on('click',show)
 tray.setContextMenu(Menu.buildFromTemplate([{label:'打开工作台',click:show},{label:'置顶',type:'checkbox',click:i=>hub.setAlwaysOnTop(i.checked)},{label:'开机启动',type:'checkbox',checked:app.getLoginItemSettings().openAtLogin,click:i=>app.setLoginItemSettings({openAtLogin:i.checked})},{label:'退出',click:()=>app.quit()}]))
 globalShortcut.register('CommandOrControl+Alt+Space',show)
 }
 hub.webContents.on('console-message',(_,d)=>{if(smoke)console.log(d.message)})
 await hub.loadFile(path.join(__dirname,'app.html'))
 if(smoke){
 const result=await native({action:'health'})
 await new Promise(r=>setTimeout(r,900))
 const report=await hub.webContents.executeJavaScript('window.runStress()')
 for(const hostname of ['chatgpt.com','claude.ai','gemini.google.com','grok.com']){
 const ses=require('electron').session.fromPartition('persist:'+hostname)
 ses.protocol.handle('https',()=>new Response('<html><body><div id="prompt-textarea" contenteditable="true" role="textbox">test</div></body></html>',{headers:{'Content-Type':'text/html'}}))
 const {id}=await tabs.create({url:'https://'+hostname+'/',active:false})
 const wc=windows.get(id).webContents
 if(wc.isLoading())await new Promise(r=>wc.once('did-finish-load',r))
 report[hostname]=await tabs.sendMessage(id,{type:'PING_STATUS'}).catch(e=>({error:e.message}))
 }
 fs.writeFileSync('stress.json',JSON.stringify({report,bridge:result.ok}))
 app.quit()
 }
}
app.on('before-quit',()=>{closing=true;host?.kill()})
if(!app.requestSingleInstanceLock())app.quit()
else{app.on('second-instance',()=>hub&&show());app.whenReady().then(start).catch(e=>{console.error(e);if(smoke)fs.writeFileSync('stress-error.txt',String(e));app.exit(1)})}


