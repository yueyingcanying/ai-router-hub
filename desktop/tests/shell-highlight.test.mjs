import test from 'node:test';
import assert from 'node:assert/strict';
import { shellHtml, shellName } from '../shell-highlight.js';
import { commandNames, subcommands } from '../shell-commands.js';

function plain(html) {
  return html.replace(/<\/?span(?: class="shell-[a-z]+")?>/g, '')
    .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}
function check(source, language, expected) {
  const html = shellHtml(source, language);
  assert.equal(plain(html), source);
  for (const [kind, values] of Object.entries(expected)) {
    const matches = [...html.matchAll(new RegExp('<span class="shell-' + kind + '">([^<]*)</span>', 'g'))];
    assert.deepEqual(matches.map(m => plain(m[1])), values, source + ' / ' + kind);
  }
}

test('multiword commands and global options', () => {
  check('git -C ./src stash pop && docker compose -f compose.yaml up -d', 'bash', {
    name: ['git','docker'], subcommand: ['stash','pop','compose','up'],
    path: ['./src','compose.yaml'], option: ['-C','-f','-d'], operator: ['&&']
  });
  check('python3.12 -m pip install -r requirements.txt; npx vitest --threads=4', 'sh', {
    name: ['python3.12','pip','npx','vitest'], subcommand: ['install'], number: ['4']
  });
});

test('PowerShell pipelines and interpolation', () => {
  check('PS C:\\repo> Get-Content "$env:USERPROFILE\\文件.txt" -TotalCount 20 | Select-String "a|b" # 查找', 'pwsh', {
    prompt: ['PS C:\\repo>'], name: ['Get-Content','Select-String'], operator: ['|'],
    variable: ['$env:USERPROFILE'], number: ['20'], comment: ['# 查找']
  });
  check('$data = Get-ChildItem ./src | Where-Object { $_.Length -gt 10 }','ps1',{
    name: ['Get-ChildItem','Where-Object'], variable: ['$data','$_']
  });
});

test('CMD flags, paths, environment variables, escaped pipes and redirects', () => {
  check('@echo off\r\nREM sample\r\ndir "%TEMP%" /s /b > out.txt 2>&1\r\necho a^|b','bat',{
    name: ['echo','dir','echo'], option: ['/s','/b'], operator: ['@','>','2>&1'], variable: ['%TEMP%'], comment: ['REM sample\r']
  });
  check('cmd.exe /c git.exe status --short','cmd',{name:['cmd.exe','git.exe'],subcommand:['status']});
});

test('shell comments, assignments and literal arguments', () => {
  check('$ NODE_ENV=production npm run build && echo \u0027$HOME\u0027 # note','bash',{
    name:['npm','echo'], subcommand:['run'], variable:['NODE_ENV'], comment:['# note']
  });
  check('git diff -- --not-a-flag | rg "one && two"','bash',{option:['--'],operator:['|']});
});

test('unknown commands and untrusted input remain literal', () => {
  check('notARealTool git diff --version','sh',{name:[],subcommand:[]});
  for (const source of ['echo "</span><img src=x>" & <script>', 'echo "&lt;\\n"','\t\r\n','"unfinished','😀 中文 \u0000','echo a \\\n  b']) {
    const html = shellHtml(source);
    assert.equal(plain(html),source);
    assert.doesNotMatch(html,/<(?:script|img)/i);
  }
});

test('all catalog entries resolve in command position', () => {
  for (const name of commandNames) {
    assert.equal(shellName(name),name);
    assert.match(shellHtml(name), /class="shell-(name|keyword)"/, name);
  }
  for (const [family, words] of subcommands) {
    for (const word of words) {
      const html = shellHtml(family+' '+word);
      assert.ok(html.endsWith('<span class="shell-subcommand">'+word+'</span>'),family+' '+word);
    }
  }
});
