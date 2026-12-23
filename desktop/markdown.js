import { fileReference, decorateFileNames } from './file-references.js';
import { shellHtml } from './shell-highlight.js';

export function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function renderInlineLite(text) {
  // Format prose separately so code, terminal snippets and generated markup stay intact.
  const inline = value => value.split(/(\x60[^\x60\n]+\x60)/g).map((part, index) => {
    if (index % 2 === 0) return decorateFileNames(part);
    const code = part.slice(1, -1);
    return fileReference(code) || '<code>' + escapeHtml(code) + '</code>';
  }).join('');
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, index) =>
    index % 2 ? '<strong>' + inline(part.slice(2, -2)) + '</strong>' : inline(part)
  ).join('');
}

// 把一行表格拆成单元格：\| 是转义的竖线、行内代码里的 | 不算分隔符
function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (ch === '`') {
      inCode = !inCode;
      cur += ch;
    } else if (ch === '|' && !inCode) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

// 分隔行（如 |---|:---:|---:|）返回每列对齐方式，不是分隔行返回 null
function parseTableSeparator(line) {
  if (!line || !line.includes('-')) return null;
  const cells = splitTableRow(line);
  if (!cells.length || !cells.every((c) => /^:?-+:?$/.test(c))) return null;
  return cells.map((c) => {
    const left = c.startsWith(':');
    const right = c.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function renderTableHtml(headerCells, aligns, bodyRows) {
  const cellHtml = (tag, cell, align) => {
    const status = tag === 'td' && /^(?:[✓✔√✅]\s*)?(?:成功|通过|已完成|success|passed)$/i.test(cell.replaceAll('**', ''));
    const cls = status ? ' class="table-success"' : '';
    const style = align && align !== 'left' ? ' style="text-align:' + align + '"' : '';
    return '<' + tag + cls + style + '>' + renderInlineLite(cell) + '</' + tag + '>';
  };
  const head = headerCells.map((c, i) => cellHtml('th', c, aligns[i])).join('');
  const body = bodyRows
    .map((row) => {
      const cells = headerCells.map((_, i) => row[i] ?? '');
      return `<tr>${cells.map((c, i) => cellHtml('td', c, aligns[i])).join('')}</tr>`;
    })
    .join('');
  return `<table><thead><tr>${head}</tr></thead>${body ? `<tbody>${body}</tbody>` : ''}</table>`;
}

const listItem = /^(\s*)([-*+]|\d+\.)\s+(.+)$/;

function renderList(lines, start, first, depth = 0) {
  const indent = first[1].length;
  const tag = /\d/.test(first[2]) ? 'ol' : 'ul';
  const items = [];
  let i = start;
  while (i < lines.length) {
    const match = listItem.exec(lines[i]);
    if (!match || match[1].length < indent) break;
    if (match[1].length > indent && depth < 20) {
      const nested = renderList(lines, i, match, depth + 1);
      items[items.length - 1] += nested.html;
      i = nested.end;
    } else {
      if ((tag === 'ol') !== /\d/.test(match[2])) break;
      items.push(renderInlineLite(match[3]));
      i++;
    }
  }
  const tree = depth === 0 && first[3].replace(/[*\x60]/g, '').match(/^(?:[A-Za-z]:[\\/].*|\S+[\\/])$/);
  const cls = tree ? ' class="file-tree"' : '';
  const html = '<' + tag + cls + '><li>' + items.join('</li><li>') + '</li></' + tag + '>';
  return { html, end: i };
}

export function renderMarkdownLite(text) {
  if (!text) return '';
  const blocks = [];
  const placeholderText = text.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = blocks.length;
    const format = /^(sh|bash|zsh|fish|shell|shellscript|console|terminal|powershell|pwsh|ps1|cmd|bat|batch)$/i.test(lang)
      ? source => shellHtml(source, lang) : escapeHtml;
    blocks.push(`<pre><code>${format(code.trimEnd())}</code></pre>`);
    return `@@CODE_BLOCK_${idx}@@`;
  });

  const lines = placeholderText.split('\n');
  const parts = [];
  let textBuf = [];
  const flushText = () => {
    while (textBuf.length && !textBuf[0].trim()) textBuf.shift();
    while (textBuf.length && !textBuf[textBuf.length - 1].trim()) textBuf.pop();
    if (!textBuf.length) return;
    parts.push(renderInlineLite(textBuf.join('\n')).replace(/\n/g, '<br>'));
    textBuf = [];
  };

  for (let i = 0; i < lines.length; i++) {
    if (/^@@CODE_BLOCK_\d+@@$/.test(lines[i])) {
      flushText();
      parts.push(lines[i]);
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(lines[i]);
    if (heading) {
      flushText();
      const level = heading[1].length;
      parts.push(`<h${level}>${renderInlineLite(heading[2])}</h${level}>`);
      continue;
    }
    const item = listItem.exec(lines[i]);
    if (item) {
      flushText();
      const list = renderList(lines, i, item);
      parts.push(list.html);
      i = list.end - 1;
      continue;
    }
    const aligns = i + 1 < lines.length ? parseTableSeparator(lines[i + 1]) : null;
    const headerCells = aligns && lines[i].includes('|') ? splitTableRow(lines[i]) : null;
    if (aligns && headerCells && headerCells.length === aligns.length) {
      flushText();
      const bodyRows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && lines[j].includes('|')) {
        bodyRows.push(splitTableRow(lines[j]));
        j++;
      }
      parts.push(renderTableHtml(headerCells, aligns, bodyRows));
      i = j - 1;
    } else {
      textBuf.push(lines[i]);
    }
  }
  flushText();

  let html = parts.join('');
  blocks.forEach((blockHtml, idx) => {
    html = html.replace(`@@CODE_BLOCK_${idx}@@`, () => blockHtml);
  });
  return html;
}
