'use strict';
// Dispatch one browser-local click on a caller-validated composer button.
// No OS cursor movement, remote debugging port, arbitrary protocol calls or fallback resend.
async function clickWebContents(wc,point,valid){
 const {x,y}=point;
 if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||!valid())throw Error('发送按钮位置或请求已失效');
 const d=wc.debugger;
 if(d.isAttached())throw Error('网页正在其他调试会话中，请手动发送');
 d.attach('1.3');
 try{
  if(!valid())throw Error('请求已取消');
  await d.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
  if(!valid())throw Error('发送请求已失效，不继续模拟点击');
  await d.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
 }finally{
  // Never retry a possibly submitted click. Detach only our own debugger.
  if(d.isAttached())d.detach();
 }
}
module.exports={clickWebContents};
