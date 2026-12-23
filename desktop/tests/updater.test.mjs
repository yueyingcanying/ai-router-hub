import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import updater from '../updater.cjs';
const {parseVersion,compareVersion,selectRelease,fetchReleases,downloadAsset,verifyFile}=updater;
const bytes=Buffer.from('synthetic updater test: never execute');
const digest=createHash('sha256').update(bytes).digest('hex');
const release=(v,over={})=>({tag_name:'desktop-v'+v,draft:false,prerelease:v.includes('-'),assets:['Setup','Portable'].map(k=>{const name='AI-Router-Hub-'+v+'-win-x64-'+k+'.exe';return {name,state:'uploaded',size:bytes.length,digest:'sha256:'+digest,browser_download_url:'https://github.com/yueyingcanying/ai-router-hub/releases/download/desktop-v'+v+'/'+name}}),...over});
test('SemVer alpha.10 > alpha.9, alpha < beta < rc < stable, no downgrade',()=>{
 assert(compareVersion(parseVersion('2.0.0-alpha.10'),parseVersion('2.0.0-alpha.9'))>0);
 assert(compareVersion(parseVersion('2.0.0'),parseVersion('2.0.0-rc.1'))>0);
 assert(compareVersion(parseVersion('2.0.0-beta.1'),parseVersion('2.0.0-alpha.99'))>0);
 assert.equal(selectRelease([release('2.0.0-alpha.3')],'2.0.0-alpha.4'),null);
 assert.equal(selectRelease([release('2.1.0-alpha.1')],'2.0.0'),null);
 assert.equal(selectRelease([release('2.0.0-alpha.9'),release('2.0.0-alpha.10')],'2.0.0-alpha.4').version.text,'2.0.0-alpha.10');
});
test('exclude drafts, non-desktop tags, malformed release and ambiguous/missing hashes',()=>{
 assert.equal(selectRelease([release('99.0.0',{draft:true}),{...release('9.0.0'),tag_name:'v9.0.0'}],'2.0.0-alpha.4'),null);
 const r=release('2.0.0-alpha.5');r.assets[0].digest=null;r.assets.push({...r.assets[1]});
 assert.equal(selectRelease([r],'2.0.0-alpha.4').assets.length,0);
});
test('valid assets only from exact repository, release tag and asset names',()=>{
 const r=release('2.0.0-alpha.5');
 const good=selectRelease([r],'2.0.0-alpha.4');assert.deepEqual(good.assets.map(a=>a.kind),['setup','portable']);
 for(const u of ['https://github.com.evil.invalid/yueyingcanying/ai-router-hub/releases/download/x','https://github.com/other/project/releases/download/desktop-v2.0.0-alpha.5/'+r.assets[0].name,'http://github.com/yueyingcanying/ai-router-hub/releases/download/desktop-v2.0.0-alpha.5/'+r.assets[0].name]){
   const bad=structuredClone(r);bad.assets[0].browser_download_url=u;assert.deepEqual(selectRelease([bad],'2.0.0-alpha.4').assets.map(a=>a.kind),['portable']);
 }
});
test('read API release list with anonymous fixed URL and fail on HTTP failure',async()=>{
 let count=0;const r=await fetchReleases('2.0.0-alpha.4',async(url,opts)=>{count++;assert.equal(url,'https://api.github.com/repos/yueyingcanying/ai-router-hub/releases?per_page=30');assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,undefined);return new Response(JSON.stringify([release('2.0.0-alpha.5')]))});
 assert.equal(count,1);assert.equal(r.version.text,'2.0.0-alpha.5');
 await assert.rejects(fetchReleases('2.0.0-alpha.4',async()=>new Response('limited',{status:403})),/403/);
});
async function fixture(fn){const dir=await mkdtemp(join(tmpdir(),'hub-update-fixture-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('trusted release CDN redirect + genuine bytes, file verified again before launch',()=>fixture(async dir=>{
 const asset=selectRelease([release('2.0.0-alpha.5')],'2.0.0-alpha.4').assets[0];
 let calls=0;
 const file=await downloadAsset(asset,dir,async(url,options)=>{calls++;assert.equal(options.redirect,'manual');if(calls===1)return new Response(null,{status:302,headers:{location:'https://release-assets.githubusercontent.com/example?signature=abc'}});assert.match(url,/^https:\/\/release-assets.githubusercontent.com/);return new Response(bytes)});
 assert.equal(calls,2);assert.deepEqual(await readFile(file),bytes);await verifyFile(file,asset);
 await writeFile(file,Buffer.alloc(bytes.length,10));await assert.rejects(verifyFile(file,asset),/SHA256/);
}));
test('bad digest/length, untrusted redirect and network failure leave no partial executable',()=>fixture(async dir=>{
 const asset=selectRelease([release('2.0.0-alpha.5')],'2.0.0-alpha.4').assets[0];
 for(const response of [()=>new Response(Buffer.alloc(bytes.length)),()=>new Response(Buffer.alloc(bytes.length+1)),()=>new Response(null,{status:302,headers:{location:'https://evil.invalid/payload'}}),()=>new Response('bad',{status:500})]){
  await assert.rejects(downloadAsset(asset,dir,async()=>response()));assert.deepEqual(await readdir(dir),[]);
 }
}));
