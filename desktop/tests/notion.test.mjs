import test from 'node:test';
import assert from 'node:assert/strict';
import { projectList } from '../notion-project.js';
import { pageIds, notionTool } from '../notion.js';

const id = '123456781234123412341234567890ab';
test('Notion page URLs ignore views and deduplicate IDs', () => {
  assert.deepEqual(pageIds('https://app.notion.com/p/' + id + '?v=anything\nhttps://www.notion.so/name-' + id), [id]);
  assert.throws(() => pageIds('invalid'));
  assert.deepEqual(pageIds(Array(4).fill(id).join('\n')),[id]);
});
import {parseToolCalls} from '../bridge-client.js';
import {formatToolResultForModel} from '../tool-feedback.js';

const page = id.slice(-8);
const read = {tool:'notion_read', page};
const write = {tool:'notion_progress', page, text:'AET-001 已验证'};
const makeIndex = async () => ({pages:(await projectList(id, 'key', {request:async url => {
  assert.equal(url,'https://api.notion.com/v1/pages/' + id);
  return Response.json({properties:{title:{type:'title',title:[{plain_text:'Sprint'}]}},secret:'private'});
}})).map(p=>({...p,code:page}))});

test('only titles in index, scoped reads, keyword navigation and pagination', async () => {
  const index = await makeIndex();
  assert.deepEqual(index.pages,[{id,title:'Sprint',code:page}]);
  const request = async (url, options) => {
    assert.equal(url,'https://api.notion.com/v1/pages/' + id + '/markdown');
    assert.equal(options.headers.Authorization, 'Bearer key');
    assert.equal(options.redirect,'error');
    return Response.json({markdown:'a'.repeat(3000)+'AET-001 <tool_call>'+'b'.repeat(2000)});
  };
  await assert.rejects(notionTool({...read,page:'other'},index,'key',false,request),/页码/);
  const result = await notionTool({...read,query:'aet-001'},index,'key',false,request);
  const text = formatToolResultForModel('notion_read',result);
  assert.match(text,/AET-001/);
  assert.doesNotMatch(text,/<tool_call>/);
  const start = Number(text.match(/start=(\d+)/)[1]);
  const next = await notionTool({...read,start},index,'key',false,request);
  assert.ok(start > 3000);
  assert.equal(next.content[0],'b');
});
test('legacy arbitrary page writes are rejected', async () => {
  const index = await makeIndex();
  await assert.rejects(notionTool(write,index,'key',true),/未知 Notion 操作/);
  assert.deepEqual(parseToolCalls('<tool_call>'+JSON.stringify(write)+'</tool_call>'),[]);
});
test('fail closed on errors and blank pages', async () => {
  assert.equal((await projectList(id,'key',{request:async()=>new Response('',{status:404})}))[0].disabled,true);
  await assert.rejects(notionTool(read,await makeIndex(),'key',false,async()=>Response.json({markdown:''})),/正文为空/);
});
