import { commandNames, subcommands } from './shell-commands.js';

const keywords = new Set('if then elif else fi for while until do done case esac function try catch finally switch foreach in return throw param begin process end'.split(' '));
const wrappers = new Set('env sudo command exec npx bunx uvx xargs nohup'.split(' '));
const launchers = new Set(['npm exec', 'pnpm exec', 'pnpm dlx', 'yarn dlx', 'uv run', 'poetry run', 'bun x']);
const optionValues = new Set(['-C', '-c', '--git-dir', '--work-tree', '-u', '--user', '--prefix', '--cwd', '-f', '--file', '--project-directory', '-p', '--project-name', '--context', '-n', '--namespace']);
const windowsTools = new Set('cmd dir copy del move rd xcopy robocopy tasklist taskkill findstr where ipconfig netstat chcp'.split(' '));
const variable = /\$\{[^}\r\n]*\}|\$(?:[\w?]+:)?[\w?]+|%[\w()]+%|%[0-9*]/g;
const pathLike = /[\\/]|\.[a-zA-Z0-9]{1,12}$|^[.~]$|[*?]/;

function paint(kind, text) {
  const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return kind ? '<span class="shell-' + kind + '">' + safe + '</span>' : safe;
}

function interpolated(text, kind) {
  let html = '', offset = 0;
  for (const match of text.matchAll(variable)) {
    if (match.index > offset) html += paint(kind, text.slice(offset, match.index));
    html += paint('variable', match[0]);
    offset = match.index + match[0].length;
  }
  return offset < text.length ? html + paint(kind, text.slice(offset)) : html;
}

function argument(word) {
  if (/^[+-]?(?:\d+(?:\.\d+)?|0x[\da-f]+)(?:ms|s|kb|mb|gb)?$/i.test(word)) return paint('number', word);
  if (/^(true|false|null)$/i.test(word)) return paint('keyword', word);
  return interpolated(word, pathLike.test(word) ? 'path' : '');
}

export function shellName(word) {
  const name = word.toLowerCase().replace(/\.(exe|cmd|bat)$/i, '');
  if (/^python3\.\d+$/.test(name)) return 'python3';
  return commandNames.has(name) ? name : '';
}

// Presentation only. Never query the host, expand variables, or run the input.
// Consume every character, even in partial commands streamed by the model.
export function shellHtml(source, language = '') {
  const text = String(source);
  const cmd = /^(cmd|bat|batch)$/i.test(language);
  const powershell = /^(powershell|pwsh|ps1|psm1)$/i.test(language);
  const posix = /^(sh|bash|zsh|fish|shellscript)$/i.test(language);
  const prompt = /(?:PS [^>\r\n]*>|[a-z]:\\[^>\r\n]*>|[$❯])(?=[ \t])/iy;
  const token = /[ \t]+|[\\^\x60]\r?\n|\r?\n|&&|\|\||\|&|\d*>>?&\d|\d*>>?|\d*<<|[<|;&(){}]|"(?:\\[\s\S]|\x60[\s\S]|[^"\\\x60])*"?|'[^']*'?|\$\{[^}\r\n]*\}|(?:\^[|&<>]|\\[ |;&<>]|\x60[ |;&<>]|[^ \t\r\n"'|;&<>(){}])+|[\s\S]/gy;
  let html = '', family = '', needCommand = true, valueNext = false;
  let options = true, assignment = false;
  function reset() {
    family = '';
    needCommand = options = true;
    valueNext = assignment = false;
  }
  let match;
  while ((match = token.exec(text))) {
    const word = match[0];
    const key = word.toLowerCase();
    if (needCommand && (match.index === 0 || text[match.index - 1] === '\n')) {
      prompt.lastIndex = match.index;
      const prefix = prompt.exec(text);
      if (prefix) {
        token.lastIndex = prompt.lastIndex;
        html += paint('prompt', prefix[0]);
        continue;
      }
    }
    if (/^[ \t]/.test(word) || /^[\\^\x60]\r?\n$/.test(word)) {
      html += paint('', word);
      assignment = false;
      continue;
    }
    if (/^\r?\n$/.test(word)) {
      html += word;
      reset();
      continue;
    }
    if ((!cmd && word.startsWith('#')) || (!posix && !powershell && needCommand && /^(?:@?rem|::)$/i.test(word))) {
      const newline = text.indexOf('\n', match.index);
      token.lastIndex = newline < 0 ? text.length : newline;
      html += paint('comment', text.slice(match.index, token.lastIndex));
      continue;
    }
    if (/^[|;&(){}]/.test(word)) {
      html += paint('operator', word);
      reset();
      continue;
    }
    if (/^\d*[<>]/.test(word)) {
      html += paint('operator', word);
      valueNext = !word.includes('&');
      continue;
    }
    if (/^["']/.test(word)) {
      html += word[0] === '"' ? interpolated(word, 'string') : paint('string', word);
      if (!assignment && !valueNext) needCommand = false;
      valueNext = assignment = false;
      continue;
    }
    if (valueNext) {
      html += argument(word);
      valueNext = false;
      continue;
    }
    const assign = /^(\$?(?:env:)?[a-z_]\w*)=(.*)$/i.exec(word);
    if (assign && (needCommand || family === 'set' || family === 'export')) {
      html += paint('variable', assign[1]) + paint('operator', '=') + argument(assign[2]);
      assignment = !assign[2];
      continue;
    }
    if (word === '=' && family === '$') {
      html += paint('operator', word);
      reset();
      continue;
    }
    if (needCommand && (key === '@echo' || key === '@set')) {
      html += paint('operator', '@') + paint('name', word.slice(1));
      family = key.slice(1);
      needCommand = false;
      continue;
    }
    if (needCommand && keywords.has(key)) {
      html += paint('keyword', word);
      continue;
    }
    const winFlag = (cmd || windowsTools.has(family)) && /^\/[a-z?][\w:-]*$/i.test(word);
    if (options && (/^--?[a-z_]/i.test(word) || word === '--' || winFlag)) {
      const eq = word.indexOf('=');
      if (eq !== -1) {
        const value = word.slice(eq + 1);
        html += paint('option', word.slice(0, eq)) + paint('operator', '=');
        html += /^[a-z][\w-]*$/i.test(value) ? paint('string', value) : argument(value);
      } else {
        html += paint('option', word);
        if (word === '--') {
          options = false;
          family = '';
        } else if (family === 'cmd' && /^\/[ck]$/i.test(word)) {
          reset();
        } else if (/^(python[23]?|py)$/.test(family) && word === '-m') {
          reset();
        } else if (optionValues.has(word) && (needCommand || subcommands.has(family))) {
          valueNext = true;
        }
      }
      continue;
    }
    if (needCommand) {
      const name = shellName(word);
      html += name ? paint('name', word) : argument(word);
      family = word.startsWith('$') ? '$' : name;
      needCommand = wrappers.has(name);
      options = true;
    } else if (subcommands.get(family)?.has(key)) {
      html += paint('subcommand', word);
      family += ' ' + key;
      if (launchers.has(family)) reset();
    } else {
      html += argument(word);
      if (!windowsTools.has(family)) family = '';
    }
  }
  return html;
}
