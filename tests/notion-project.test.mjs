import test from 'node:test';
import assert from 'node:assert/strict';
import {buildProject,projectList,summarize} from '../notion-project.js';
import {projectPicker} from '../project-picker.js';

const root='1'.repeat(32), child='2'.repeat(32), other='3'.repeat(32);
const folder='4'.repeat(32), db='5'.repeat(32), source='6'.repeat(32), row='7'.repeat(32);
const rich = plain_text => [{plain_text}];
const page = (id,name) => ({object:'page',id,properties:{name:{type:'title',title:rich(name)}}});
const list = (...results) => ({results,has_more:false});
const para = t => ({type:'paragraph',paragraph:{rich_text:rich(t)}});
const children = id => 'blocks/'+id+'/children?page_size=100';
function fake(map) {
  return {delay:0,request:async (url,options) => {
    const path=url.split('/v1/')[1];
    const obj=map[path];
    if(!obj) return new Response('',{status:404});
    return Response.json(typeof obj==='function'?obj(options):obj);
  }};
}

test('project discovery and scan follow pagination, scoped hierarchy and fresh edits',async()=>{
  const map={
    search:opts=>{
      assert.equal(opts.method,'POST');
      return JSON.parse(opts.body).start_cursor?list(page(other,'PRIVATE')):{results:[page(root,'Root')],has_more:true,next_cursor:'c'};
    },
    ['pages/'+root]:page(root,'Root'),
    [children(root)]:{results:[para('目标：开发'),{type:'link_to_page',link_to_page:{page_id:other}}],has_more:true,next_cursor:'next'},
    [children(root)+'&start_cursor=next']:list({id:folder,type:'toggle',toggle:{},has_children:true}),
    [children(folder)]:list({id:child,type:'child_page',child_page:{title:'Sprint'}}),
    [children(child)]:list({type:'to_do',to_do:{checked:false,rich_text:rich('AET-001 完成渲染')}},para('风险：内存不足'))
  };
  assert.equal((await projectList('','key',fake(map))).length,2);
  const first=await buildProject(root,'key',fake(map));
  assert.deepEqual(first.pages.map(p=>p.id),[root,child]);
  assert.match(first.text,/风险：内存不足/);
  assert.match(first.text,/待办 1/);
  assert.match(first.text,/AET-001/);
  assert.doesNotMatch(first.text,/PRIVATE|33333333/);
  map[children(child)]=list(para('进度：完成测试'));
  const second=await buildProject(root,'key',fake(map));
  assert.match(second.text,/完成测试/);
  assert.doesNotMatch(second.text,/内存不足/);
  delete map[children(child)];
  await assert.rejects(buildProject(root,'key',fake(map)),/Sprint.*404/);
});
test('database pages include status, nested body and coverage warnings',async()=>{
  const item=page(row,'任务');
  item.properties.status={type:'status',status:{name:'待验收'}};
  const map={
    ['pages/'+root]:page(root,'Root'),
    [children(root)]:list({id:db,type:'child_database',child_database:{title:'看板'}}),
    ['databases/'+db]:{data_sources:[{id:source}]},
    ['data_sources/'+source+'/query']:opts=>{assert.equal(opts.method,'POST');return list(item);},
    [children(row)]:list(para('验收：通过测试'),{type:'unsupported'})
  };
  const result=await buildProject(root,'key',fake(map));
  assert.match(result.text,/看板[\s\S]*待验收[\s\S]*通过测试/);
  assert.match(result.text,/覆盖提示/);
});
test('late milestones, risks and criteria can outrank opening text',()=>{
  const s=summarize([{text:'普通背景。'.repeat(100)+'风险：内存。验收：运行。当前里程碑：启动。'}],true);
  for(const word of ['内存','运行','启动']) assert.ok(s.includes(word));
});
test('picker resets on switch and excludes stale reads, approval state and other roots',async t=>{
  const elements={};
  const oldDocument=globalThis.document,oldOption=globalThis.Option,oldFetch=globalThis.fetch;
  t.after(()=>{Object.assign(globalThis,{document:oldDocument,Option:oldOption,fetch:oldFetch});});
  globalThis.document={getElementById:id=>elements[id]??={classList:{add(){},remove(){}},add(){},replaceChildren(){this.value='';}}};
  globalThis.Option=class {};
  const map={search:list(page(root,'One'),page(other,'Two')),['pages/'+root]:page(root,'One'),['pages/'+other]:page(other,'Two'),
    [children(root)]:list(para('目标：第一')), [children(other)]:list(para('目标：第二'))};
  globalThis.fetch=fake(map).request;
  const picker=projectPicker({toggle:{checked:true},invalidate(){},activate(){},settings:()=>({input:'',token:'key'})});
  await picker.open();
  elements.projectSelect.value=root;
  const stale=elements.projectSelect.onchange();
  elements.projectSelect.value=other;
  const fresh=elements.projectSelect.onchange();
  assert.equal(picker.ready(),false);
  await Promise.all([stale,fresh]);
  assert.throws(()=>picker.index({projectRoot:root}));
  const conv={projectRoot:other};
  assert.doesNotMatch(picker.index(conv).text,/第一/);
  picker.index(conv).pages[0].read=true;
  assert.equal(picker.index(conv).pages[0].read,undefined);
  delete map[children(other)];
  await elements.projectRefresh.onclick();
  assert.equal(picker.ready(),false);
  assert.equal(elements.projectPreview.textContent,'');
});

test('distinct risks and milestones remain visible after a progress update',()=>{
  const s=summarize([{text:'[进度 2026] 测试通过'}, {heading:true,text:'当前里程碑'}, {text:'阶段二'},
    {text:'风险：显存'}, {text:'风险：兼容性'}],true);
  for (const text of ['阶段二','显存','兼容性','测试通过']) assert.ok(s.includes(text));
});

test('related roots share one page index, only main gets a journal, including nested overlap', async()=>{
  const log='8'.repeat(32);
  const journalTitle='10｜AI 每日工作日志';
  const map={
    ['pages/'+root]:page(root,'Main'),
    ['pages/'+other]:page(other,'Other'),
    ['pages/'+log]:{...page(log,journalTitle),parent:{page_id:root}},
    [children(root)]:list({id:child,type:'child_page',child_page:{title:'Nested'}},
      {id:log,type:'child_page',child_page:{title:journalTitle}}),
    [children(log)]:list({type:'to_do',to_do:{checked:false,rich_text:rich('Main pending')}}),
    [children(child)]:list(para('Nested content')),
    [children(other)]:list(para('Other content'),{id:folder,type:'child_page',child_page:{title:journalTitle}})
  };
  const combined=await buildProject(root,'key',{...fake(map),related:[other,child,root]});
  assert.deepEqual(combined.pages.map(p=>p.id),[root,child,other]);
  assert.equal(combined.journal.id,log);
  assert.match(combined.text,/Other content/);
  assert.match(combined.text,/Main pending/);
  assert.equal(combined.text.split('Nested content').length,2);
  map[children(other)]=list(para('Other content'));
  const switched=await buildProject(other,'key',{...fake(map),related:[root]});
  assert.equal(switched.journal,null);
  assert.doesNotMatch(switched.text,/Main pending/);
});

test('picker adds, promotes and removes related projects in the same conversation', async t=>{
  const original=globalThis.document, originalOption=globalThis.Option, oldFetch=globalThis.fetch;
  t.after(()=>{globalThis.document=original;globalThis.Option=originalOption;globalThis.fetch=oldFetch;});
  const dom={};
  const element=()=>({value:'',children:[],classList:{add(){},remove(){}},
    add(item){this.children.push(item);},append(item){this.children.push(item);},
    replaceChildren(...nodes){this.children=nodes;this.value='';}});
  globalThis.document={getElementById:id=>dom[id]??=element(),createElement:element};
  globalThis.Option=class {};
  globalThis.fetch=fake({search:list(page(root,'Alpha'),page(other,'Beta')),
    ['pages/'+root]:page(root,'Alpha'),['pages/'+other]:page(other,'Beta'),
    [children(root)]:list(),[children(other)]:list()}).request;
  const conv={id:'existing',messages:[{content:'keep'}]};
  const src=(await import('node:fs')).readFileSync(new URL('../app.js',import.meta.url),'utf8');
  const code=src.slice(src.indexOf('    activate(root,roots) {'),src.indexOf('\n  });',src.indexOf('    activate(root,roots) {')));
  const {activate}=Function('getActiveConv','saveStorage','return ({'+code+'})')(()=>conv,async()=>{});
  const picker=projectPicker({toggle:{checked:true},settings:()=>({token:'key',input:''}),activate,invalidate(){}});
  await picker.open();
  dom.projectSelect.value=root;
  await dom.projectSelect.onchange();
  dom.addRelated.value=other;
  await dom.addRelated.onchange();
  assert.deepEqual(conv.projectRoots,[root,other]);
  dom.projectSelect.value=other;
  await dom.projectSelect.onchange();
  assert.deepEqual(conv.projectRoots,[other,root]);
  await dom.relatedProjects.children[0].onclick();
  assert.deepEqual(conv.projectRoots,[other]);
  assert.equal(conv.webScope,'');
  assert.equal(conv.messages[0].content,'keep');
});
