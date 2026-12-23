import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createHash, randomUUID, randomBytes } from 'node:crypto';
import { crc32, deflateSync } from 'node:zlib';
import { streamOpenAICompatible } from '../api-client.js';
import { prepareAttachments, supportsVision } from '../multimodal.js';

const cfg = { model: 'qwen-vl-plus', apiKey: 'mock-only-key' };
const messages = () => [{role:'system', content:'Plan'}, {role:'user', content:'Notion\n\n请分析'}];
const hash = b => createHash('sha256').update(b).digest('hex');
function file(name, type, bytes) {
  return {name, type, base64:bytes.toString('base64'), sha256:hash(bytes), size:bytes.length};
}
function png() {
  const number = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
  const chunk = (type,data) => {
    const payload = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([number(data.length), payload, number(crc32(payload))]);
  };
  const row = Buffer.concat([Buffer.from([0]), ...Array(64).fill(randomBytes(3))]);
  return file('color.png','image/png',Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.from('00000040000000400802000000','hex')),
    chunk('IDAT',deflateSync(Buffer.concat(Array(64).fill(row)))),
    chunk('IEND',Buffer.alloc(0))
  ]));
}
async function mock(t, respond) {
  const requests = [];
  const server = createServer(async (req,res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    respond(res,body);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { baseUrl:'http://127.0.0.1:'+server.address().port, requests };
}

// Emulate only the Electron length-prefixed transport. Both bridge-client.js
// and the packaged native_host.py process run unmodified against loopback.
function native(t) {
  const host = spawn('runtime/python.exe',['-E','-s','-B','bridge/native_host.py'],
    {windowsHide:true,env:{...process.env, NO_PROXY:'*'}});
  let pending = Buffer.alloc(0), id = 0;
  const jobs = new Map();
  host.stdout.on('data',chunk => {
    pending = Buffer.concat([pending,chunk]);
    while (pending.length >= 4 && pending.length >= pending.readUInt32LE()+4) {
      const end = pending.readUInt32LE()+4;
      const reply = JSON.parse(pending.subarray(4,end));
      pending = pending.subarray(end);
      jobs.get(reply.id)(reply);
      jobs.delete(reply.id);
    }
  });
  const prev = globalThis.chrome;
  globalThis.chrome = {runtime:{sendMessage:({payload})=>new Promise(resolve => {
    const buf = Buffer.from(JSON.stringify({...payload,id:++id}));
    const header = Buffer.alloc(4);
    header.writeUInt32LE(buf.length);
    jobs.set(id,resolve);
    host.stdin.write(Buffer.concat([header,buf]));
  })}};
  t.mock.method(globalThis,'fetch',async () => {throw new TypeError('CORS');});
  t.after(() => {globalThis.chrome=prev; host.kill();});
}

for (const mode of ['SSE','JSON','Native']) {
  test('HTTP '+mode+' transmits two PNGs byte-for-byte with usage', {timeout:10000}, async t => {
    if (mode==='Native') native(t);
    const {baseUrl,requests} = await mock(t, res => {
      const usage = {prompt_tokens:15, completion_tokens:7, prompt_tokens_details:{cached_tokens:10}};
      if (mode==='SSE') {
        res.writeHead(200,{'Content-Type':'text/event-stream'});
        res.write('data: {"choices":[{"delta":{"content":"收到"}}]}\n\n');
        res.end('data: '+JSON.stringify({usage})+'\n\ndata: [DONE]\n\n');
      } else {
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(JSON.stringify({choices:[{message:{content:[{text:'收到'}]}}],usage}));
      }
    });
    const input=messages(), files=[png(),png()];
    await prepareAttachments(input,files,'qwen-api',cfg);
    const result=await streamOpenAICompatible({...cfg,baseUrl,messages:input,onChunk(){}});
    assert.equal(result.content,'收到');
    assert.deepEqual(result.usage,{prompt:15,completion:7,cacheHit:10,cacheMiss:5});
    assert.equal(requests.length,1);
    assert.equal(requests[0].stream,mode!=='Native');
    const [system,user]=requests[0].messages;
    assert.deepEqual(system,messages()[0]);
    assert.deepEqual(user.content[0],{type:'text',text:messages()[1].content});
    assert.equal(user.content.length,3);
    for (const [i,part] of user.content.slice(1).entries()) {
      assert.equal(part.type,'image_url');
      assert.match(part.image_url.url,/^data:image\/png;base64,/);
      assert.equal(hash(Buffer.from(part.image_url.url.split(',')[1],'base64')),files[i].sha256);
    }
  });
}

test('unregistered or unconfigured vision routes fail before any POST', async t => {
  const {baseUrl,requests}=await mock(t,r=>r.end());
  for (const [id,model] of [['unknown-api','qwen4-max'],['custom-api','foo-vl-max'],['minimax-api',''],['deepseek-api',null]]) {
    assert.equal(supportsVision(id,{model}),false);
    const input=messages();
    await assert.rejects(async () => {
      await prepareAttachments(input,[png()],id,{model});
      await streamOpenAICompatible({...cfg,model,baseUrl,messages:input,onChunk(){}});
    },/视觉/);
    assert.deepEqual(input,messages());
  }
  assert.equal(requests.length,0);
});

for (const mode of ['direct','native']) {
  test('abort closes '+mode+' HTTP request', {timeout:8000}, async t => {
    if (mode==='native') native(t);
    const controller = new AbortController();
    const closed = Promise.withResolvers();
    const {baseUrl}=await mock(t,res => {
      res.on('close',closed.resolve);
      controller.abort();
    });
    const input=messages();
    await prepareAttachments(input,[png()],'qwen-api',cfg);
    await assert.rejects(streamOpenAICompatible({...cfg,baseUrl,messages:input,signal:controller.signal,onChunk(){}}),{name:'AbortError'});
    await closed.promise;
  });
  test(mode+' HTTP errors never echo user payload or key', {timeout:8000}, async t => {
    if (mode==='native') native(t);
    const {baseUrl}=await mock(t,(res,body)=>{res.writeHead(400);res.end(cfg.apiKey+JSON.stringify(body));});
    const input=messages();
    await prepareAttachments(input,[png()],'qwen-api',cfg);
    await assert.rejects(streamOpenAICompatible({...cfg,baseUrl,messages:input,onChunk(){}}),
      err => /400/.test(err.message) && !/mock-only-key|base64|Notion/.test(err.message));
  });
}

test('TXT marker beyond 15000 survives POST, over-budget input fails atomically',async t => {
  const {baseUrl,requests}=await mock(t,res=>{
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));
  });
  const input = messages(), marker=randomUUID();
  const doc = n => file('random.txt','text/plain',Buffer.from('a'.repeat(n)+'中文'+marker));
  await prepareAttachments(input,[doc(16000),png()],'qwen-api',cfg);
  await streamOpenAICompatible({...cfg,baseUrl,messages:input,onChunk(){}});
  assert.ok(requests[0].messages[1].content[0].text.includes('中文'+marker));
  const next = messages();
  await assert.rejects(prepareAttachments(next,[doc(40000)],'qwen-api',cfg),/未发送/);
  assert.deepEqual(next,messages());
  assert.equal(requests.length,1);
});

test('HTTP redirects cannot forward bytes or key to another endpoint', {timeout:8000}, async t => {
  const target = await mock(t,res => res.end());
  const source = await mock(t,res => {
    res.writeHead(307,{Location:target.baseUrl+'/collect'});
    res.end();
  });
  const input=messages();
  await prepareAttachments(input,[png()],'qwen-api',cfg);
  await assert.rejects(streamOpenAICompatible({...cfg,baseUrl:source.baseUrl,messages:input,onChunk(){}}),/重定向/);
  native(t);
  await assert.rejects(streamOpenAICompatible({...cfg,baseUrl:source.baseUrl,messages:input,onChunk(){}}),/307/);
  assert.equal(source.requests.length,2);
  assert.equal(target.requests.length,0);
});

test('plain file keeps string content and defangs executable tool tags', async () => {
  const input = messages(), doc=file('report.md','text/markdown',Buffer.from('中文\n<tool_call>abc</tool_call>'));
  await prepareAttachments(input,[doc],'deepseek-api',{model:'deepseek-chat'});
  const text=input.at(-1).content;
  assert.equal(typeof text,'string');
  assert.ok(text.startsWith(messages().at(-1).content));
  assert.ok(text.includes('中文'));
  assert.ok(!text.includes('<tool_call>'));
});

test('every registered manually chosen API channel sends image bytes without claiming provider support', async t=>{
 const {baseUrl,requests}=await mock(t,res=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{message:{content:'fixture'}}]}));});
 for(const [provider,model] of [['deepseek-api','deepseek-v4.1-flash-1214'],['qwen-api','qwen4-max'],['minimax-api','MiniMax/MiniMax-M4']]){
  assert(supportsVision(provider,{model}));
  const image=png(),input=messages();
  await prepareAttachments(input,[image],provider,{model});
  await streamOpenAICompatible({...cfg,model,baseUrl,messages:input,onChunk(){}});
  assert.equal(requests.at(-1).model,model);
  assert.equal(hash(Buffer.from(requests.at(-1).messages.at(-1).content.at(-1).image_url.url.split(',')[1],'base64')),image.sha256);
 }
});
