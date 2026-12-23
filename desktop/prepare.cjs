const fs=require('fs')
const sources=['common','chatgpt','claude','gemini','grok']
let code=fs.readFileSync('remote.cjs','utf8')
for(const name of sources){
 const host={chatgpt:'chatgpt.com',claude:'claude.ai',gemini:'gemini.google.com',grok:'grok.com'}[name]
 code+='\nif ('+(host?'location.origin==="https://'+host+'"':'true')+') {\n'+fs.readFileSync('adapters/'+name+'.js','utf8')+'\n}\n'
}
fs.writeFileSync('provider.cjs',code)
