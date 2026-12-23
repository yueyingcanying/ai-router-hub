// Run in two separate Electron processes with a disposable profile and loopback server.
const {app} = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const {createServer} = require('node:http')
const root = path.resolve(__dirname,'..')
const profile = process.argv.at(-1)
assert(path.basename(profile).startsWith('hub-check-'))
const retry = process.argv.includes('--retry')
app.setPath('userData', profile)
process.env.USERPROFILE = profile
app.disableHardwareAcceleration()
const fixtures = path.join(root,'audit','fixtures')
const manifest = JSON.parse(fs.readFileSync(path.join(fixtures,'manifest.json')))
const bytes = name => fs.readFileSync(path.join(fixtures,name))
const hash = b => createHash('sha256').update(b).digest('hex')
const calls = []
const server = createServer(async(req,res)=>{
  res.setHeader('Access-Control-Allow-Origin','*')
  res.setHeader('Access-Control-Allow-Headers','authorization,content-type')
  if(req.method==='OPTIONS')return res.end()
  const chunks=[]
  for await(const chunk of req) chunks.push(chunk)
  const {model,messages} = JSON.parse(Buffer.concat(chunks))
  assert(retry ? model==='qwen3-vl-plus' : ['qwen-vl-plus','deepseek-v4.1-flash-1214'].includes(model))
  calls.push(messages)
  res.setHeader('Content-Type','text/event-stream')
  res.end('data: '+JSON.stringify({choices:[{delta:{content:'mock-ok'}}],usage:{prompt_tokens:42}})+'\n\ndata: [DONE]\n\n')
})
const wait = ms=>new Promise(r=>setTimeout(r,ms))
app.once('browser-window-created',(_,win)=>{
  const wc = win.webContents
  wc.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(d,cb)=>cb({cancel:new URL(d.url).hostname!=='127.0.0.1'}))
  wc.on('console-message',(_,d)=>{if(d.level==='error') console.error(d.message.slice(0,180))})
  wc.once('did-finish-load',()=>check(wc).then(()=>app.quit()).catch(async e=>{
    console.error(e,await wc.executeJavaScript('document.body.innerText.slice(-480)'))
    app.exit(1)
  }))
})
async function check(wc){
  const js = s=>wc.executeJavaScript(s)
  const until = async s=>{
    for(let i=0;i<65;i++){if(await js(s))return; await wait(100)}
    throw Error(s)
  }
  await wait(750)
  if(!retry){
    const dialog=require('electron').dialog;
    const updateModule=require(process.argv.includes('--asar')?path.join(root,require('../package.json').build.directories.output,'win-unpacked/resources/app.asar/updater.cjs'):'../updater.cjs');
    const oldFetch=updateModule.fetchReleases,oldDialog=dialog.showMessageBox;
    let checked=0,shown=0;
    updateModule.fetchReleases=async()=>{checked++;return null};
    dialog.showMessageBox=async(_,opts)=>{assert.match(opts.message,/已是可用最新版本/);shown++;return {response:0}};
    try{
      assert.equal(await js('typeof desktop.checkUpdate'), 'function');
      await js('document.getElementById("checkUpdate").click()');
      await until('!document.getElementById("checkUpdate").disabled');
      assert.equal(checked,1);assert.equal(shown,1);
    } finally {updateModule.fetchReleases=oldFetch;dialog.showMessageBox=oldDialog;}
  }
  const cfg={model:retry?'qwen3-vl-plus':'qwen-vl-plus',baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'mock'}
  await js('desktop.store("set",{settings:{qwen:'+JSON.stringify(cfg)+',deepseek:'+JSON.stringify({...cfg,model:'deepseek-v4.1-flash-1214'})+'}})')
  const loaded = new Promise(r=>wc.once('did-finish-load',r))
  wc.reload()
  await loaded
  await wait(650)
  await js(`window.$=s=>document.querySelector(s);window.count=()=>document.querySelectorAll('.file-chip').length;
    modelSelect.value='qwen-api'; window.alert=m=>window.lastAlert=m; window.confirm=()=>true;
    window.dt=names=>{const d=new DataTransfer();for(const [name,b] of names)d.items.add(new File([Uint8Array.fromBase64(b)],name));return d};void 0`)
  const add = async(kind,names,n)=>{
    const payload=JSON.stringify(names.map(name=>[name,bytes(name).toString('base64')]))
    await js(`{const d=dt(${payload});`+({
      paste:"promptInput.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true,cancelable:true}))",
      drop:"promptInput.dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}))",
      picker:"filePickerInput.files=d.files; filePickerInput.dispatchEvent(new Event('change'))"
    })[kind]+'}')
    await until('count()==='+n+' && !$("#attachedFilesBar [role=alert]")')
  }
  const send = async(text,n)=>{
    await js('promptInput.value='+JSON.stringify(text)+'; sendBtn.click()')
    await until('!sendBtn.classList.contains("stopping") && !!$(".retry-select")')
    assert.equal(calls.length,n)
  }
  if(!retry){
    assert(await js(`{const d=new DataTransfer();d.setData('text/plain','**普通文本**');promptInput.dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,cancelable:true}))}`))
    for(const payload of ["[1,2,3]","new Uint8Array(13*1024*1024)"]){
      await js(`{const d=new DataTransfer();d.items.add(new File([new Uint8Array(${payload})],'bad.png'));promptInput.dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}))}`)
      await until('attachedFilesBar.innerText.includes("未添加")')
      await js('$("#attachedFilesBar button").click()')
    }
    await add('paste',['sample.png'],1)
    await add('drop',['sample.png'],2)
    await until('document.querySelectorAll(".file-chip img").length===2')
    await js('$(".file-chip button").click()')
    await js('modelSelect.value="auto";sendBtn.click()')
    await until('window.lastAlert?.includes("兼容网页") && count()===1')
    await js('modelSelect.value="deepseek-api"')
    await send('',1)
    assert.equal(calls[0].at(-1).content[1].type,'image_url')
    await js('modelSelect.value="qwen-api"')
    await send('**纯文本**',2)
    assert(calls[1].every(m=>typeof m.content==='string'))
    await add('picker',Object.keys(manifest).slice(0,3),3)
    await add('drop',Object.keys(manifest).slice(3),6)
    await js("modelSelect.dispatchEvent(new Event('change'));promptInput.value='读取标识'")
    await wait(300)
    try { fs.writeFileSync(path.join(root,'audit','composer.png'),(await wc.capturePage()).toPNG()) }
    catch(e) { if(!String(e).includes('UnknownVizError'))throw e; console.log('Screenshot unavailable: UnknownVizError; continue live DOM/request assertions'); }
    await send('读取标识',3)
  } else {
    await js(`{const s=$(".retry-select");s.value='qwen-api';s.dispatchEvent(new Event('change'))}`)
    for(let n=0;n<80&&!calls.length;n++)await wait(100)
    await until('!sendBtn.classList.contains("stopping") && document.body.innerText.includes("mock-ok")')
    assert.equal(calls.length,1)
  }
  const parts=calls.at(-1).at(-1).content
  const digest=hash(Buffer.from(parts[1].image_url.url.split(',')[1],'base64'))
  assert.equal(digest,hash(bytes('sample.png')))
  for(const [name,id] of Object.entries(manifest))if(!name.endsWith('png'))assert(parts[0].text.includes(id),name)
  const data=await js('desktop.store("get","conversations")')
  const refs=data.conversations[0].messages.at(-2).attachments
  assert(!JSON.stringify(data).includes('base64'))
  for(const f of refs)assert.equal(hash(bytes(f.name)),f.sha256)
  if(retry){
    await js('$(".history-del").click()')
    await wait(300)
    await assert.rejects(js('desktop.readAttachment('+JSON.stringify(refs[0])+')'))
  }
  console.log(JSON.stringify({retry,requests:calls.length,digest,refs:refs.length,verified:true}))
}
server.listen(0,'127.0.0.1',()=>require(process.argv.includes('--asar') ? path.join(root,require('../package.json').build.directories.output,'win-unpacked/resources/app.asar/main.cjs') : '../main.cjs'))
setTimeout(()=>app.exit(2),45000).unref()
