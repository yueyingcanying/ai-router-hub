const fs = require('node:fs')
fs.mkdirSync('vendor', {recursive:true})
fs.copyFileSync('node_modules/fflate/esm/browser.d.ts','vendor/fflate.d.ts')
fs.writeFileSync('vendor/pdf.d.mts', "export * from 'pdfjs-dist'\n")
for (const file of ['build/pdf.mjs','build/pdf.worker.mjs','cmaps','standard_fonts','LICENSE']) {
  fs.cpSync('node_modules/pdfjs-dist/'+file, 'vendor/'+file.replace('build/',''), {recursive:true})
}
fs.copyFileSync('node_modules/fflate/esm/browser.js','vendor/fflate.js')
fs.copyFileSync('node_modules/fflate/LICENSE','vendor/fflate-LICENSE')
