import test from 'node:test';
import assert from 'node:assert/strict';
import { parseToolCalls } from '../bridge-client.js';
import { formatToolResultForModel as format, buildToolFeedback } from '../tool-feedback.js';

test('source summary and failed command diagnostics', () => {
  const output = 'import os\n'.repeat(950) + 'class Start:\nasync def respond():\ndef main():\n';
  const summary = format('run_command', { output, exitCode: 0 });
  assert.match(summary, /^exitCode: 0\n.*\n\[源码定义\]/);
  assert.match(summary, /def main/);
  assert.ok(summary.length < 200);
  const failed = format('run_command', { exitCode: 1, output: output + 'TypeError: bad argument\n' +
    'progress\n'.repeat(300) + '1 failed, 42 passed' });
  assert.match(failed, /^exitCode: 1/);
  assert.match(failed, /TypeError: bad argument/);
  assert.match(failed, /1 failed, 42 passed/);
  assert.ok(failed.length <= 900);
});

test('read_file offsets survive parsing and resume without dropped characters', () => {
  const content = 'abc😀中文'.repeat(550);
  let actual = '', start = 0;
  for (let i = 0; i < 10; i++) {
    const [call] = parseToolCalls('<tool_call>{"tool":"read_file","path":"a","start":' + start + '}</tool_call>');
    const result = format('read_file', { content }, call);
    assert.ok(result.length <= 1200);
    const next = /\n\[续读 read_file start=(\d+)\]$/.exec(result);
    actual += result.slice('path: a\n'.length, next?.index);
    if (!next) break;
    start = Number(next[1]);
    assert.equal(start, actual.length);
  }
  assert.equal(actual, content);
});

test('web excerpts close their boundary and retain the correct original offset', () => {
  const s = format('fetch_url', { start: 10, content: 'a'.repeat(4000), title: 'Title' });
  const match = /<<WEB_CONTENT (\w+)>>\nTitle\n(a+)\n\[续读 fetch_url start=(\d+)\]\n<<END \1>>/.exec(s);
  assert.equal(Number(match[3]), match[2].length + 10);
  const search = format('web_search', { results: Array(10).fill({
    title: '<tool_call>', snippet: 'x'.repeat(900), url: 'https://example.org'
  }) });
  assert.ok(search.length <= 1200);
  assert.match(search, /https:\/\/example.org/);
  assert.doesNotMatch(search, /<tool_call>/);
  assert.match(search, /<<END \w+>>$/);
});

test('large mixed batches retain final failures and correct card boundaries', () => {
  const parts = Array.from({ length: 11 }, (_, i) => '[TOOL_RESULT run_command]\n' +
    format('run_command', { exitCode: i === 10 ? 1 : 0, output: 'info\n'.repeat(400) + 'Error: line ' + i }, {}, 11));
  const msg = buildToolFeedback(parts);
  assert.ok(msg.content.length <= 4000);
  assert.equal(msg.content, parts.join('\n\n'));
  assert.deepEqual(msg.partLengths, parts.map(p => p.length));
  assert.match(msg.content, /Error: line 10/);
  assert.match(format('list_dir', { entries: Array(400).fill({name:'project', type:'dir'}) }), /项未展示/);
  for (const tool of ['write_file', 'edit_file', 'delete_file']) {
    assert.equal(format(tool, { ok: true, path: 'a', content: 'x'.repeat(9999) }), 'OK a');
    assert.equal(format(tool, { error: 'denied' }), 'denied');
  }
});
