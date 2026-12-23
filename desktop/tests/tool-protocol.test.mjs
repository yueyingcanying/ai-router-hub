import test from 'node:test';
import assert from 'node:assert/strict';
import {parseToolCalls,hasToolCallTag} from '../bridge-client.js';

const open='<tool_call>', close='</tool_call>';
const call=(v)=>open+JSON.stringify(v)+close;
const read={tool:'read_file',path:'fixture.txt'};
const tag=call(read);
test('plain prose, inline/fenced examples and quoted replies never trigger tools',()=>{
  for (const text of [
    JSON.stringify(read), 'Explanation of '+open+' tag',
    'Example:\n'+tag, '\x60'+tag+'\x60',
    '\x60\x60\x60json\n'+tag+'\n\x60\x60\x60',
    '> '+tag, 'Ordinary text\n\n'+tag,
    'The DSML example is <|DSML|invoke name="read_file">',
    'Example:\n    '+tag
  ]) {
    assert.equal(hasToolCallTag(text),false,text);
    assert.deepEqual(parseToolCalls(text),[],text);
  }
});
test('only a complete dedicated tool response executes, even with multiple blocks',()=>{
  assert.deepEqual(parseToolCalls(' \n'+tag+'\n'+call({tool:'list_dir',path:'.'})+'\n'),
    [read,{tool:'list_dir',path:'.'}]);
  assert.deepEqual(parseToolCalls(tag+tag),[read]);
  assert.equal(hasToolCallTag(open),true);
  for(const text of [open,tag+' explanation',tag+open,tag+call({tool:'bad'}),
      open+'prefix '+JSON.stringify(read)+close, open+JSON.stringify(read)+' suffix'+close,
      call({tool:'read_file'}),call({tool:'run_command',command:''}),
      call({tool:'write_file',path:'test.txt'}),call({tool:'read_file',path:''})]) {
    assert.deepEqual(parseToolCalls(text),[],text);
  }
});
test('tool-looking data inside a JSON string remains unchanged and is not executed',()=>{
  const content='line 1\n'+tag+'\nliteral '+close+'\nC:\\test\\foo\nliteral \\n\n"quoted"';
  const write={tool:'write_file',path:'fixture.txt',content};
  assert.deepEqual(parseToolCalls(call(write)),[write]);
  assert.deepEqual(parseToolCalls(open+JSON.stringify(write,null,2)+close),[write]);
  assert.deepEqual(parseToolCalls(open+'{"tool":"write_file","path":"fixture.txt","content":"line1\nline2"}'+close),
    [{tool:'write_file',path:'fixture.txt',content:'line1\nline2'}]);
  assert.equal(parseToolCalls(call({...write,content:'line1\\nline2'}))[0].content,'line1\\nline2');
});
test('DSML wrapper, fullwidth delimiters, malformed leftovers and prototype rejection',()=>{
  const ds='<|DSML|invoke name="read_file"><|DSML|parameter name="path" string="true">fixture.txt</|DSML|parameter></|DSML|invoke>';
  assert.deepEqual(parseToolCalls(ds),[read]);
  assert.deepEqual(parseToolCalls('<|DSML|calls>'+ds+'</|DSML|calls>'),[read]);
  assert.deepEqual(parseToolCalls(ds.replaceAll('|','｜')),[read]);
  for (const text of ['explain '+ds,ds+' prose', '<|DSML|calls>'+ds, '<|DSML|calls>'+ds+'</|DSML|tool_calls>',
      ds.replace('</|DSML|invoke>','unexpected</|DSML|invoke>'),
      ds.replace('</|DSML|invoke>','<|DSML|parameter name="path" string="true">other</|DSML|parameter></|DSML|invoke>'),
      ds.replace('name="path"','name="__proto__"')]) {
    assert.deepEqual(parseToolCalls(text),[],text);
  }
});
test('model cannot add confirmation flags or arbitrary dispatch fields',()=>{
  assert.deepEqual(parseToolCalls(call({...read,confirmed:true,channel:'admin',action:'delete_file'})),[read]);
  const batch={tool:'batch_tools',calls:[read,{tool:'write_file',path:'fixture.txt'}]};
  assert.deepEqual(parseToolCalls(call(batch)),[]);
});
