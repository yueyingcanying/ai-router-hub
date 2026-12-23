'use strict';
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {Readable,Transform}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const REPO='yueyingcanying/ai-router-hub';
const API='https://api.github.com/repos/'+REPO+'/releases?per_page=30';
const DOWNLOAD_HOSTS=new Set(['github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com']);
const MAX_ASSET=512*1024*1024;
const MAX_JSON=4*1024*1024;
function parseVersion(v){
  const m=/^(?:desktop-v)?(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-(alpha|beta|rc)\.(0|[1-9]\d{0,5}))?$/.exec(String(v));
  return m?{text:m[1]+'.'+m[2]+'.'+m[3]+(m[4]?'-'+m[4]+'.'+m[5]:''),parts:[+m[1],+m[2],+m[3],m[4]?({alpha:0,beta:1,rc:2})[m[4]]:3,+(m[5]||0)],pre:!!m[4]}:null;
}
function compareVersion(a,b){for(let i=0;i<a.parts.length;i++)if(a.parts[i]!==b.parts[i])return Math.sign(a.parts[i]-b.parts[i]);return 0;}
function assetFor(asset,tag,version){
  if(!asset||asset.state!=='uploaded'||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>MAX_ASSET||!/^sha256:[a-f0-9]{64}$/i.test(asset.digest||''))return null;
  const names={
    ['AI Router Hub Setup '+version+'.exe']:'setup',
    ['AI Router Hub '+version+'.exe']:'portable',
    ['AI-Router-Hub-'+version+'-win-x64-Setup.exe']:'setup',
    ['AI-Router-Hub-'+version+'-win-x64-Portable.exe']:'portable'
  };
  if(!Object.hasOwn(names,asset.name))return null;
  let url;try{url=new URL(asset.browser_download_url)}catch{return null;}
  if(url.protocol!=='https:'||url.hostname!=='github.com'||url.port||url.username||url.password||url.search||url.hash)return null;
  let decoded;try{decoded=decodeURIComponent(url.pathname)}catch{return null;}
  if(decoded!=='/'+REPO+'/releases/download/'+tag+'/'+asset.name)return null;
  return {kind:names[asset.name],name:asset.name,size:asset.size,sha256:asset.digest.slice(7).toLowerCase(),url:url.href};
}
function selectRelease(list,currentText){
  const current=parseVersion(currentText);
  if(!current||!Array.isArray(list))throw Error('无法识别当前版本或发布列表');
  const candidates=[];
  for(const r of list){
    if(!r||r.draft!==false||typeof r.tag_name!=='string'||!r.tag_name.startsWith('desktop-v')||!Array.isArray(r.assets))continue;
    const version=parseVersion(r.tag_name);
    if(!version||compareVersion(version,current)<=0||(!current.pre&&(version.pre||r.prerelease)))continue;
    const assets=r.assets.map(a=>assetFor(a,r.tag_name,version.text)).filter(Boolean);
    const unique=assets.filter(a=>assets.filter(b=>b.kind===a.kind).length===1);
    candidates.push({version,tag:r.tag_name,assets:unique});
  }
  candidates.sort((a,b)=>compareVersion(b.version,a.version));
  // Do not silently skip a newer version whose asset metadata is incomplete.
  return candidates[0]||null;
}
async function fetchReleases(current,fetchImpl=fetch){
  const response=await fetchImpl(API,{headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'AI-Router-Hub'},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok||!response.body)throw Error('检查更新失败（HTTP '+response.status+'）');
  const chunks=[];let size=0;
  for await(const chunk of response.body){size+=chunk.length;if(size>MAX_JSON)throw Error('发布列表过大');chunks.push(Buffer.from(chunk));}
  return selectRelease(JSON.parse(Buffer.concat(chunks).toString('utf8')),current);
}
function validDownloadUrl(raw){
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||!DOWNLOAD_HOSTS.has(u.hostname))throw Error('更新下载地址不可信');
  return u;
}
async function downloadResponse(url,fetchImpl,signal){
  let u=validDownloadUrl(url);
  for(let count=0;count<6;count++){
    const resp=await fetchImpl(u.href,{redirect:'manual',headers:{'User-Agent':'AI-Router-Hub'},signal});
    if([301,302,303,307,308].includes(resp.status)){
      const next=resp.headers.get('location');
      await resp.body?.cancel();
      if(!next)throw Error('更新重定向缺少地址');
      u=validDownloadUrl(new URL(next,u));
      continue;
    }
    if(!resp.ok||!resp.body)throw Error('下载更新失败（HTTP '+resp.status+'）');
    return resp;
  }
  throw Error('更新重定向过多');
}
async function verifyFile(file,asset){
  const stat=await fsp.stat(file);
  if(!stat.isFile()||stat.size!==asset.size)throw Error('安装包大小校验失败');
  const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);
  if(hash.digest('hex')!==asset.sha256)throw Error('安装包 SHA256 校验失败');
}
async function downloadAsset(asset,downloads,fetchImpl=fetch){
  if(!asset||!['setup','portable'].includes(asset.kind)||!/^AI[ -]Router[ -]Hub(?:[ A-Za-z0-9.-]+)\.exe$/.test(asset.name)||!Number.isSafeInteger(asset.size)||asset.size<=0||asset.size>MAX_ASSET||!(/^[a-f0-9]{64}$/).test(asset.sha256))throw Error('更新资源不完整');
  const u=validDownloadUrl(asset.url);
  if(u.hostname!=='github.com'||!u.pathname.startsWith('/'+REPO+'/releases/download/'))throw Error('更新源不可信');
  const dir=await fsp.mkdtemp(path.join(downloads,'AI-Router-Hub-update-'));
  const dest=path.join(dir,asset.name),part=dest+'.part';
  try{
    const resp=await downloadResponse(asset.url,fetchImpl,AbortSignal.timeout(300000));
    const hash=createHash('sha256');let total=0;
    const counter=new Transform({transform(chunk,_,cb){total+=chunk.length;if(total>asset.size)return cb(Error('安装包大小超过发布记录'));hash.update(chunk);cb(null,chunk);}});
    await pipeline(Readable.fromWeb(resp.body),counter,fs.createWriteStream(part,{flags:'wx'}));
    if(total!==asset.size||hash.digest('hex')!==asset.sha256)throw Error('安装包 SHA256 或大小校验失败，禁止运行');
    await fsp.rename(part,dest);
    return dest;
  }catch(e){
    // Only files/dir created for this attempt are removed; never recursively delete.
    await fsp.unlink(part).catch(()=>{}); await fsp.rmdir(dir).catch(()=>{}); throw e;
  }
}
module.exports={parseVersion,compareVersion,selectRelease,assetFor,fetchReleases,downloadAsset,verifyFile};
