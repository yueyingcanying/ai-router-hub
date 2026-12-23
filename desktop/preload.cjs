const {contextBridge,ipcRenderer:ipc}=require('electron')
contextBridge.exposeInMainWorld('desktop',{
 checkUpdate:()=>ipc.invoke('check-update'),
 archive:op=>ipc.invoke('archive',op),finished:()=>ipc.invoke('finished'),testing:process.argv.includes('--stress-test'), send:msg=>ipc.invoke('hub',msg),
 readAttachment:ref=>ipc.invoke('attachment-read',ref),
 store:(op,arg)=>ipc.invoke('storage',op,arg),
 listen:fn=>ipc.on('chunk',(_,msg)=>fn(msg)),
 notion:(url,opts)=>ipc.invoke('notion',url,opts)
})

