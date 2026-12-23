import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import electron from 'electron';
test('isolated Electron native CDP click produces exactly one trusted event',()=>{
 const p=mkdtempSync(join(tmpdir(),'hub-click-check-'));
 try{
  const r=spawnSync(electron,['tests/native-send-window.cjs',p],{encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/one accepted, revoked request rejected/);
 }finally{rmSync(p,{recursive:true,force:true,maxRetries:5})}
});
