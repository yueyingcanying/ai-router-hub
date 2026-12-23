const {app,BrowserWindow}=require('electron');
const {clickWebContents}=require('../send-click.cjs');
const assert=require('node:assert/strict');
app.setPath('userData',process.argv.at(-1));
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
 const w=new BrowserWindow({show:false,width:500,height:300,webPreferences:{contextIsolation:true,sandbox:true}});
 await w.loadURL('data:text/html,'+encodeURIComponent('<button style="margin:50px" id="send">Send fixture</button><script>window.events=[];send.onclick=e=>events.push(e.isTrusted)</script>'));
 const point=await w.webContents.executeJavaScript('(()=>{let r=send.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()');
 await clickWebContents(w.webContents,point,()=>true);
 const got=await w.webContents.executeJavaScript('events');
 assert.deepEqual(got,[true]);assert.equal(w.webContents.debugger.isAttached(),false);
 await assert.rejects(clickWebContents(w.webContents,point,()=>false));
 assert.deepEqual(await w.webContents.executeJavaScript('events'),[true]);
 console.log('trusted local click: one accepted, revoked request rejected, detached');
 w.destroy();app.exit(0);
}).catch(e=>{console.error(e);app.exit(1)});
