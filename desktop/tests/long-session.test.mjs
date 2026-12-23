import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
test('411 tool records stay accessible without mounting all cards', () => {
  const element = () => ({ children: [], append(child) { this.children.push(child); } });
  const page = vm.runInNewContext(src.slice(src.indexOf('const pageOffsets'), src.indexOf('function renderToolPanel')) +
    '\ndetailPage', {document: {createElement: element}});
  const items = Array.from({length:411}, (_, i) => i);
  const owner = {};
  let parent, visible;
  function draw(target) {
    parent = element();
    visible = page(items, owner, parent, draw, 20, target);
  }
  draw();
  assert.deepEqual(visible, items.slice(-20));
  const seen = [...visible];
  while (visible[0] > 0) {
    parent.children[0].children.find(b => b.textContent === '上一页').onclick();
    seen.unshift(...visible);
  }
  assert.deepEqual(seen, items);
  draw(211);
  assert.ok(visible.includes(211));
  parent.children[0].children.find(b => b.textContent === '最新').onclick();
  assert.deepEqual(visible, items.slice(-20));
});
