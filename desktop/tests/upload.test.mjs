import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import electron from 'electron';
import register from '../background.js';

test('Electron loopback upload — file bytes, per-card completion, cancellation and negative cases', () => {
  const profile = mkdtempSync(path.join(tmpdir(), 'router-upload-'));
  try {
    const r = spawnSync(electron, [fileURLToPath(new URL('./upload-window.cjs', import.meta.url)), profile],
      {encoding:'utf8', timeout:45000, windowsHide:true});
    console.log(r.stdout.trim());
    assert.equal(r.status, 0, [r.error, r.stderr, r.stdout].join('\n'));
  } finally {
    rmSync(profile, {recursive:true, force:true, maxRetries:4});
  }
});

test('取消等待加载中的网页请求后不得再派发附件', async () => {
  let handle;
  const sent = [];
  const tab = {id:10, status:'complete'};
  register({runtime:{id:'mock',onMessage:{addListener:fn => handle = fn}},
    storage:{session:{get:async () => ({})}}, tabs:{onRemoved:{addListener(){}},
      query:async () => [tab], get:async () => tab, update:async () => {},
      sendMessage:async (_,msg) => {sent.push(msg.type); return {ready:true};}}});
  const request = type => new Promise(resolve => handle({type, requestId:'one', providerId:'gpt-web'},
    {url:'chrome-extension://mock/'}, resolve));
  const flight = request('DISPATCH_WEB_PROMPT');
  await request('STOP_WEB_WATCH');
  assert.equal((await flight).ok, false);
  assert.equal(sent.includes('SEND_PROMPT'), false);
});
