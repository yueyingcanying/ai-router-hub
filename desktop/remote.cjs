const {ipcRenderer:ipc}=require('electron')
const chrome={runtime:{id:'desktop',sendMessage:msg=>ipc.invoke('stream',msg),
 onMessage:{addListener(fn){ipc.on('request',(_,id,msg)=>fn(msg,{},result=>ipc.send('answer',id,result)))}}}}
