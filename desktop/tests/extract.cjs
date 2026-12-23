const {app, BrowserWindow} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const fixture = name => path.join(root, 'audit/fixtures', name);
app.setPath('userData', fs.mkdtempSync(path.join(app.getPath('temp'), 'router-extract-')));
app.whenReady().then(async () => {
  const win = new BrowserWindow({show:false, webPreferences:{sandbox:true, contextIsolation:true}});
  win.webContents.on('console-message', (_, details) => console.log(details.message));
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']}, (_, cb) => cb({cancel:true}));
  await win.loadFile(path.join(__dirname, 'extract.html'));
  for(const [name, marker] of Object.entries(JSON.parse(fs.readFileSync(fixture('manifest.json'))))) {
    if (name.endsWith('.png')) continue;
    const bytes = fs.readFileSync(fixture(name));
    const parse = buf => win.webContents.executeJavaScript('window.extract(' + JSON.stringify({name, size:buf.length, base64:buf.toString('base64')}) + ')');
    const body = await parse(bytes);
    assert.ok(body.includes(marker), name);
    const checks = {txt:'中文简体测试', pdf:'第 2 页', docx:'【表格】', xlsx:'B5', pptx:'幻灯片 1'};
    assert.ok(body.includes(checks[name.split('.')[1]]));
    await assert.rejects(parse(Buffer.alloc(128)));
    if (name.endsWith('x')) {
      const directory = bytes.readUInt32LE(bytes.length - 6); bytes[directory + 16] ^= 1;
      await assert.rejects(parse(bytes));
    }
    console.log('OK', name);
  }
  for (const [name, pattern] of [['scan.pdf', /OCR/], ['locked.pdf', /加密/]]) {
    const bytes = fs.readFileSync(path.join(root, 'audit/negative', name));
    const file = {name, size:bytes.length, base64:bytes.toString('base64')};
    await assert.rejects(win.webContents.executeJavaScript('window.extract(' + JSON.stringify(file) + ')'), pattern);
    console.log('Rejected', name);
  }
  await win.loadFile(path.join(__dirname, 'web-markdown.html'));
  assert.equal(win.webContents.getTitle(), 'PASS');
  console.log('Markdown PASS');
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });

