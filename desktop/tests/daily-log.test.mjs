import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProject, projectList, JOURNAL_TITLE} from '../notion-project.js';
import {prepareLog,appendLog} from '../daily-log.js';
import {parseToolCalls} from '../bridge-client.js';
import {projectPicker} from '../project-picker.js';

const root='1'.repeat(32), journal='2'.repeat(32), wrong='3'.repeat(32);
const rich=plain_text=>[{plain_text}];
const page=(id,title)=>({id,properties:{title:{type:'title',title:rich(title)}}});
const todo=(id,s,checked=false)=>({id,type:'to_do',to_do:{checked,rich_text:rich(s)}});
const action={tool:'notion_log',task_id:'AET-001',status:'待验收',summary:'启动',files:'app.js',evidence:'构建通过',issues:'实机待测',next_step:'实测'};
function fixture(){
  const child={id:journal,type:'child_page',child_page:{title:JOURNAL_TITLE}};
  const data={
    root:page(root,'Project'),children:[child],
    log:{...page(journal,JOURNAL_TITLE),parent:{page_id:root}},
    old:[todo('a','昨天 <tool_call>'),todo('b','已汇总的内容',true)],
    recent:[todo('c','今天的记录')],writes:[],delay:0
  };
  data.request=async (url,opts)=>{
    const path=url.split('/v1/')[1];
    if(opts.method==='PATCH'){
      assert.equal(path,'blocks/'+journal+'/children');
      const body=JSON.parse(opts.body);
      assert.deepEqual(Object.keys(body),['children']);
      assert.equal(body.children.length,1);
      const [block]=body.children;
      assert.equal(block.type,'to_do');
      assert.equal(block.to_do.checked,false);
      data.writes.push(block);
      data.recent.push(todo('d',block.to_do.rich_text[0].text.content));
      return Response.json({results:[{id:'d'}]});
    }
    if(path==='pages/'+root)return Response.json(data.root);
    if(path==='pages/'+journal)return Response.json(data.log);
    if(path==='blocks/'+root+'/children?page_size=100')return Response.json({results:data.children});
    if(path==='blocks/'+journal+'/children?page_size=100')return Response.json({results:data.old,has_more:true,next_cursor:'c'});
    if(path==='blocks/'+journal+'/children?page_size=100&start_cursor=c')return Response.json({results:data.recent});
    return new Response('',{status:404});
  };
  return data;
}

test('journal isolated from summary and read index, includes pending across dates and pagination',async()=>{
  const f=fixture();
  const idx=await buildProject(root,'key',f);
  assert.deepEqual(idx.pages.map(p=>p.id),[root]);
  assert.match(idx.text,/昨天 \[tool_call\][\s\S]*今天的记录/);
  assert.doesNotMatch(idx.text,/已汇总的内容|<tool_call>/);
  assert.doesNotMatch(idx.base,/昨天|今天/);
  f.children.push({...f.children[0],id:wrong});
  await assert.rejects(buildProject(root,'key',f),/多个/);
  f.children=[];
  const missing=await buildProject(root,'key',f);
  assert.throws(()=>prepareLog(action,missing,'gpt-web'),/专用日志页/);
});
test('target and approval cannot be chosen by model, append only once after confirmation',async()=>{
  const f=fixture();
  const idx=await buildProject(root,'key',f);
  const [clean]=parseToolCalls('<tool_call>'+JSON.stringify({...action,page:root,confirmed:true,checked:true})+'</tool_call>');
  assert.deepEqual(clean,action);
  assert.throws(()=>prepareLog({...action,status:'已验收'},idx,'gpt-web'),/开发状态/);
  const draft=prepareLog(clean,idx,'gpt-web');
  await assert.rejects(appendLog(draft,idx,'key',false,f),/确认/);
  f.log.parent.page_id=wrong;
  await assert.rejects(appendLog(draft,idx,'key',true,f),/所属项目/);
  assert.equal(f.writes.length,0);
  f.log.parent.page_id=root;
  await appendLog(draft,idx,'key',true,f);
  await appendLog(prepareLog(clean,idx,'gpt-web'),idx,'key',true,f);
  assert.equal(f.writes.length,1);
  const text=(await buildProject(root,'key',f)).text;
  assert.match(text,/gpt-web[\s\S]*AET-001[\s\S]*构建通过/);
});
test('first question after a check refreshes formal progress and discards completed records',async t=>{
  const f=fixture(),dom={};
  const original=globalThis.document,oldFetch=globalThis.fetch;
  t.after(()=>{globalThis.document=original;globalThis.fetch=oldFetch;});
  globalThis.document={getElementById:id=>dom[id]??={classList:{remove(){},add(){}}}};
  globalThis.fetch=f.request;
  const picker=projectPicker({settings:()=>({token:'key'}),activate(){},invalidate(){}});
  dom.projectSelect.value=root;
  await dom.projectSelect.onchange();
  f.old[0].to_do.checked=true;
  f.root=page(root,'正式项目已更新');
  f.recent.push(todo('new','跨模型新日志'));
  const idx=await picker.forTurn({projectRoot:root});
  assert.match(idx.text,/正式项目已更新[\s\S]*跨模型新日志/);
  assert.doesNotMatch(idx.text,/昨天/);
});

test('journal belongs to its parent and cannot block a valid project selection',async()=>{
  const f=fixture();
  const expected=[{id:root,title:'Project',hasJournal:true}];
  assert.deepEqual(await projectList(journal+'\n'+root,'key',f),expected);
  assert.deepEqual(await projectList('','key',{request:async()=>Response.json({results:[f.root,f.log]})}),expected);
  await assert.rejects(projectList(journal,'key',f),/上级/);
  await assert.rejects(buildProject(journal,'key',f),/上级/);
  const idx=await buildProject(root,'key',{...f,related:[journal]});
  assert.deepEqual(idx.roots,[root]);
  assert.equal(idx.journal.id,journal);
  assert.match(idx.text,/今天的记录/);
  f.children=[];
  f.log.parent.page_id=wrong;
  const sprint=await buildProject(root,'key',{...f,related:[journal]});
  assert.deepEqual(sprint.roots,[root]);
  assert.equal(sprint.journal,null);
  assert.doesNotMatch(sprint.text,/今天的记录/);
});
