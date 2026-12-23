const listeners=new Set()
desktop.listen(m=>listeners.forEach(fn=>fn(m)))
window.chrome ||= {}
Object.assign(window.chrome,{
 storage:{local:Object.fromEntries(['get','set','remove'].map(k=>[k,v=>desktop.store(k,v)]))},
 runtime:{id:'desktop',connect:()=>({onMessage:{addListener:f=>listeners.add(f)},onDisconnect:{addListener(){}}}),
 onMessage:{addListener(){}}, getURL:p=>new URL(p,location.href).href,
 sendMessage(msg,cb){const p=desktop.send(msg);return cb?p.then(cb,e=>cb({ok:false,error:e.message})):p}}
})
const originalFetch=window.fetch.bind(window)
window.fetch=async(url,opts={})=>{
 if(!String(url).startsWith('https://api.notion.com/v1/'))return originalFetch(url,opts)
 const {signal,...options}=opts
 signal?.throwIfAborted()
 const {text,status,headers}=await desktop.notion(url,options)
 signal?.throwIfAborted()
 return new Response(text,{status,headers})
}
