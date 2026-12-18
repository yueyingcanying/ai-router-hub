// File labels are presentation only. Icons use CSS or local SVG and add no text to copies.
const types = new Map();
for (const [suffixes, badge, color] of [
  ['js mjs cjs', 'JS', 'gold'], ['jsx', 'JSX', 'cyan'], ['ts mts cts', 'TS', 'blue'],
  ['tsx', 'TSX', 'cyan'], ['py pyw pyi', 'PY', 'teal'], ['vue', 'V', 'teal'],
  ['html htm', '</>', 'orange'], ['css scss sass less', '#', 'blue'],
  ['json jsonc jsonl', '{}', 'gold'], ['yaml yml toml ini', '⚙', 'slate'],
  ['ps1 psm1 psd1', '>_', 'blue'], ['sh bash zsh cmd bat', '>_', 'teal'],
  ['md mdx', 'M↓', 'blue'], ['txt csv', '≡', 'slate'], ['xml svg', '</>', 'orange'],
  ['go', 'GO', 'cyan'], ['rs', 'RS', 'orange'], ['java', 'J', 'orange'],
  ['c h', 'C', 'blue'], ['cpp hpp cc', 'C++', 'blue'], ['cs', 'C#', 'purple'],
  ['rb', 'RB', 'red'], ['php', 'PHP', 'purple'], ['sql', 'SQL', 'cyan'],
  ['kt kts', 'KT', 'purple'], ['swift', 'S', 'orange'], ['dart', 'D', 'blue'],
  ['pdf', 'PDF', 'red'], ['png gif jpg jpeg webp ico', '▧', 'purple']
]) {
  for (const suffix of suffixes.split(' ')) types.set(suffix, { badge, color });
}

const python = '<svg class="file-python" viewBox="0 0 24 24" aria-hidden="true">' +
  [0, 180].map(angle => '<path transform="rotate(' + angle + ' 12 12)" fill="currentColor" fill-rule="evenodd" d="M6.5 6V4Q6.5 1 12 1T17.5 4V8Q17.5 11.5 14 11.5H9Q5.4 11.5 5.4 15.4V17H4Q1 17 1 12T4 7H12V6ZM9 3a1 1 0 1 0 0 2 1 1 0 0 0 0-2"/>').join('') + '</svg>';

function escape(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function fileReference(path) {
  if (typeof path !== 'string' || /[\r\n<>"|?*]/.test(path)) return '';
  const ext = /\.([a-z0-9]+)(?::\d+){0,2}$/i.exec(path)?.[1].toLowerCase();
  const type = types.get(ext);
  if (!type || /^(?:https?:|data:|\/\/)/i.test(path)) return '';
  const local = path.replace(/(?::\d+){1,2}$/, '');
  if (!/^(?:[a-z]:[\\/])?[^:]+$/i.test(local)) return '';
  if (/\s/.test(local) && !/^(?:[a-z]:)?[^\s]*[\\/]/i.test(local)) return '';
  const icon = type.badge === 'PY' ? python :
    '<span aria-hidden="true" class="file-glyph" data-glyph="' + escape(type.badge) + '"></span>';
  const tag = /^(?:[a-z]:|[\\/])|(?:^|[\\/])\.\.(?:[\\/]|$)/i.test(local) ? 'span' : 'button';
  const attrs = tag === 'button' ? ' type="button" title="在工作区预览文件"' : '';
  return '<' + tag + attrs + ' class="file-ref file-' + type.color + '">' +
    icon + escape(path) + '</' + tag + '>';
}

export function decorateFileNames(text) {
  // Consume URLs as a whole to avoid converting their final component into a local file.
  const words = /https?:\/\/[^\s，。；）]+|(?:[a-z]:[\\/])?[\w.@~\\/+-]+(?::\d+){0,2}/gi;
  let html = '', offset = 0;
  for (const match of text.matchAll(words)) {
    const token = match[0].replace(/\.$/, '');
    if (!token.includes('.')) continue;
    const ref = fileReference(token);
    if (!ref) continue;
    html += escape(text.slice(offset, match.index)) + ref;
    offset = match.index + token.length;
  }
  return html + escape(text.slice(offset));
}
