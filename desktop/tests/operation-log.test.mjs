import test from 'node:test';
import assert from 'node:assert/strict';
import {appendOperation, readOperations, renderOperations, operation, importOperations} from '../operation-log.js';

function mock() {
  const data = {};
  let last = Promise.resolve();
  const locks = {request:(_,fn)=>last=last.then(fn)};
  const storage = {
    get:async key=>({[key]:structuredClone(data[key])}),
    set:async changes=>Object.assign(data,structuredClone(changes))
  };
  return {data,locks,storage};
}
test('migration survives retry and preserves previous operations',async()=>{
  const {storage,locks}=mock();
  const row=operation('web',{tool:'edit_file',path:'a'},'done','work');
  const old={...row,detail:'old'};
  await appendOperation(row,storage,locks);
  assert.deepEqual(await importOperations([old],storage,locks),[old]);
  await importOperations([old],storage,locks);
  const saved=await readOperations(storage);
  assert.deepEqual(saved,[old,row]);
  assert.match(renderOperations(saved),/edit_file/);
});
test('failed read-back cannot acknowledge migration',async()=>{
  const {storage,locks}=mock();
  storage.set=async()=>{};
  await assert.rejects(importOperations([{tool:'write_file'}],storage,locks),/校验/);
});
test('parallel saves retain latest 1000 rows without command arguments',async()=>{
  const {data,storage,locks}=mock();
  const row=operation('api',{tool:'run_command',command:'test --key private'},'error','work');
  assert.equal(row.detail,'test');
  data.operationLog=Array(1000).fill(row);
  await Promise.all(['a','b'].map(detail=>appendOperation({...row,detail},storage,locks)));
  const saved=await readOperations(storage);
  assert.equal(saved.length,1000);
  assert.deepEqual(saved.slice(-2).map(r=>r.detail),['a','b']);
});
