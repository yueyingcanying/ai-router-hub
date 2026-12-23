import {test} from 'node:test';
import assert from 'node:assert/strict';
import {extractAttachment, isTextAttachment} from '../extract.js';

const file = (name, data) => {
  const bytes = Buffer.from(data);
  return {name, size:bytes.length, base64:bytes.toString('base64')};
};
test('text extraction preserves Chinese, source, line breaks and long Markdown', async () => {
  const text = '标题\r\n' + 'a'.repeat(15001) + '\n**结尾**';
  assert.equal(await extractAttachment(file('a.md', text)), text);
  assert.equal(await extractAttachment(file('a.ts', Buffer.from('\uFEFF测试文字', 'utf16le'))), '测试文字');
  assert.equal(await extractAttachment(file('a.txt', [0xd6,0xd0,0xce,0xc4])), '中文');
  for (const ext of ['json','csv','Dockerfile','py','jsx','sql']) {
    assert.equal(isTextAttachment({name:'test.' + ext}), true);
  }
});
test('unsupported, damaged, empty and oversized documents are never represented as names', async () => {
  await assert.rejects(extractAttachment(file('a.bin', 'hello')), /不支持/);
  await assert.rejects(extractAttachment(file('a.txt', [0,0,1])), /不是可读取/);
  await assert.rejects(extractAttachment(file('a.md', '\n')), /可提取/);
  await assert.rejects(extractAttachment(file('a.csv', 'a'.repeat(2000001))), /拆分/);
  await assert.rejects(extractAttachment(file('a.docx', [208,207,17,224])), /加密/);
  await assert.rejects(extractAttachment(file('a.pdf', '%PDF-1.4')), /损坏/);
});
