// Local extraction only. Never open Office relationship URLs or execute macros/formulas.
const textExtensions = new Set(
  'txt md markdown mdx rst csv tsv json jsonl ndjson jsonc html htm xml css scss sass less js jsx ts tsx cjs mjs vue svelte py pyi go java kt kts c cpp cc cxx h hpp cs php rb rs swift scala lua r sh bash zsh ps1 bat cmd sql yaml yml toml ini conf cfg properties log tex diff patch dockerfile makefile'.split(' ')
);
const extension = file => file.name.toLowerCase().split('.').pop();
export const isTextAttachment = file => textExtensions.has(extension(file)) || /^text\//i.test(file.type);
const limit = 2_000_000;
const requireValid = (ok, message = '文件损坏或格式不匹配') => {
  if (!ok) throw new Error(message);
};
function collect() {
  let length = 0;
  const blocks = [];
  return {
    add(value) {
      length += value.length + 1;
      requireValid(length <= limit, '正文超过本地解析上限 200 万字符，未发送，请拆分文件');
      blocks.push(value);
    },
    text: () => blocks.join('\n')
  };
}

function decode(bytes, chinese = false) {
  const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
  const read = label => new TextDecoder(label, { fatal: true }).decode(bytes);
  try { return read(encoding); }
  catch {
    if (chinese && encoding === 'utf-8' && !(bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191)) {
      try { return read('gb18030'); } catch { /* unsupported encoding */ }
    }
    throw new Error('编码无法识别，请转换为 UTF-8');
  }
}

async function pdfText(bytes, signal) {
  const { PDFWorker, getDocument } = await import('./vendor/pdf.mjs');
  signal?.throwIfAborted();
  const asset = path => new URL('./vendor/' + path, import.meta.url).href;
  const port = new Worker(asset('pdf.worker.mjs'), { type: 'module' });
  const worker = PDFWorker.create({port, verbosity: 0});
  let timer, abort;
  async function read() {
    const task = getDocument({
      worker, data: bytes, cMapUrl: asset('cmaps/'), cMapPacked: true,
      standardFontDataUrl: asset('standard_fonts/'), useWasm: false,
      isEvalSupported: false, stopAtErrors: true, verbosity: 0
    });
    const doc = await task.promise.catch(err => {
      throw new Error(err.name === 'PasswordException' ? 'PDF 已加密，请先解密' : 'PDF 损坏或无法解析');
    });
    requireValid(doc.numPages <= 500, 'PDF 超过 500 页，请拆分');
    const output = collect();
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const {items} = await page.getTextContent();
      const text = items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '').join('').trim();
      requireValid(text && !text.includes('\uFFFD'), 'PDF 第 ' + number + ' 页为空白、扫描件或无可读文本，本地不支持 OCR，请先识别或移除该页');
      output.add('【第 ' + number + ' 页】\n' + text);
      page.cleanup();
    }
    return output.text();
  }
  try {
    return await Promise.race([read(), new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal?.addEventListener('abort', abort, { once:true });
      timer = setTimeout(() => reject(new Error('PDF 解析超时，请拆分文件')), 30000);
      port.onerror = () => reject(new Error('无法启动 PDF 解析器'));
    })]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    worker.destroy();
    port.terminate();
  }
}

// Verify central-directory CRCs and enforce bounds before allocating inflated buffers.
const crcTable = Uint32Array.from({length:256}, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
export function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}
async function openOffice(bytes) {
  const { inflateSync } = await import('./vendor/fflate.js');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = n => view.getUint16(n, true);
  const u32 = n => view.getUint32(n, true);
  requireValid(u32(0) !== 0xe011cfd0, 'Office 文档加密或为旧版格式，请解密并另存为新版');
  requireValid(u32(0) === 0x04034b50);
  let end = bytes.length - 22;
  while (end > 0 && end >= bytes.length - 65557 && u32(end) !== 0x06054b50) end--;
  requireValid(end > 0 && u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length);
  const count = u16(end + 10);
  let cursor = u32(end + 16), total = 0;
  requireValid(count <= 4096 && cursor + u32(end + 12) === end);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    requireValid(u32(cursor) === 0x02014b50);
    requireValid(!(u16(cursor + 8) & 1), 'Office 文档已加密，请先解密');
    const method = u16(cursor + 10), packed = u32(cursor + 20), size = u32(cursor + 24);
    const nameLength = u16(cursor + 28), header = u32(cursor + 42);
    const path = decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength));
    requireValid(!files.has(path) && (method === 0 || method === 8) && u32(header) === 0x04034b50);
    const start = header + 30 + u16(header + 26) + u16(header + 28);
    requireValid(start + packed <= u32(end + 16));
    total += size;
    requireValid(total <= 48 * 1024 ** 2 && (!path.endsWith('.xml') || size <= 8 * 1024 ** 2),
      'Office 解压后过大，请拆分文件');
    const compressed = bytes.subarray(start, start + packed);
    const data = method ? inflateSync(compressed, {out: new Uint8Array(size + 1)}) : compressed;
    requireValid(data.length === size && crc32(data) === u32(cursor + 16), 'Office 文件校验失败，可能已损坏');
    files.set(path, data);
    cursor += 46 + nameLength + u16(cursor + 30) + u16(cursor + 32);
  }
  requireValid(cursor === end && files.has('[Content_Types].xml'));
  return (path, optional = false) => {
    if (optional && !files.has(path)) return null;
    requireValid(files.has(path));
    const xml = decode(files.get(path));
    requireValid(!/<!DOCTYPE|<!ENTITY/i.test(xml), '不支持含外部实体的 XML');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    requireValid(!doc.querySelector('parsererror'));
    return doc;
  };
}
const all = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
const value = (node, tag) => all(node, tag).map(n => n.textContent).join('');
const attrId = node => Array.from(node.attributes).find(attr => attr.localName === 'id' && attr.prefix)?.value;

function tableOrParagraph(node, output) {
  for (const child of node.children) {
    if (child.localName === 'tbl') {
      output.add('【表格】');
      for (const row of all(child, 'tr')) {
        output.add(all(row, 'tc').map(cell => all(cell, 'p').map(p => value(p, 't')).join(' / ')).join('\t'));
      }
    } else if (child.localName === 'p') {
      const paragraph = Array.from(child.getElementsByTagName('*')).map(n =>
        n.localName === 't' ? n.textContent : n.localName === 'tab' ? '\t' : n.localName === 'br' ? '\n' : ''
      ).join('');
      if (paragraph.trim()) output.add(paragraph);
    } else tableOrParagraph(child, output);
  }
}
function related(xml, folder, main, tag) {
  const rels = xml(folder + '/_rels/' + main + '.rels');
  const paths = new Map(all(rels, 'Relationship').map(n => [n.getAttribute('Id'), n.getAttribute('Target')]));
  return all(xml(folder + '/' + main), tag).map(node => {
    const path = paths.get(attrId(node));
    requireValid(path && !path.includes('..') && !path.includes(':'));
    return {name: node.getAttribute('name'), path: path.startsWith('/') ? path.slice(1) : folder + '/' + path};
  });
}
function workbook(xml, output) {
  const strings = xml('xl/sharedStrings.xml', true);
  const shared = strings ? all(strings, 'si').map(si => value(si, 't')) : [];
  let found = false;
  for (const sheet of related(xml, 'xl', 'workbook.xml', 'sheet')) {
    output.add('【工作表 ' + sheet.name + '】');
    for (const row of all(xml(sheet.path), 'row')) {
      for (const cell of all(row, 'c')) {
        const type = cell.getAttribute('t');
        let text = type === 'inlineStr' ? value(cell, 't') : value(cell, 'v');
        if (type === 's') {
          requireValid(/^\d+$/.test(text) && shared[Number(text)] !== undefined);
          text = shared[Number(text)];
        }
        const formula = value(cell, 'f');
        if (!formula && !text.trim()) continue;
        output.add((cell.getAttribute('r') || '?') + '\t' + (formula ? '=' + formula + '\t' : '') + text);
        found = true;
      }
    }
  }
  requireValid(found, '工作簿没有可提取的单元格内容');
}
async function officeText(bytes, format) {
  const xml = await openOffice(bytes);
  const output = collect();
  if (format === 'xlsx') workbook(xml, output);
  else if (format === 'docx') tableOrParagraph(xml('word/document.xml'), output);
  else {
    const slides = related(xml, 'ppt', 'presentation.xml', 'sldId');
    slides.forEach(({path}, index) => {
      const slide = xml(path);
      requireValid(value(slide, 't').trim(), '幻灯片第 ' + (index + 1) + ' 页无可提取文字，不支持 OCR');
      output.add('【幻灯片 ' + (index + 1) + '】');
      tableOrParagraph(slide, output);
    });
  }
  return output.text();
}

export async function extractAttachment(file, signal) {
  signal?.throwIfAborted();
  const bytes = Uint8Array.fromBase64(file.base64);
  requireValid(bytes.length && bytes.length === file.size, '附件为空或长度异常');
  const ext = extension(file);
  let body;
  if (ext === 'pdf') {
    requireValid(String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-' &&
      new TextDecoder().decode(bytes.subarray(-1024)).includes('%%EOF'), 'PDF 文件损坏或格式不匹配');
    body = await pdfText(bytes, signal);
  } else if (['xlsx', 'docx', 'pptx'].includes(ext)) {
    try { body = await officeText(bytes, ext); }
    catch (e) { throw new Error(/[\u4e00-\u9fff]/.test(e.message) ? e.message : 'Office 文件损坏或格式不兼容'); }
  } else {
    requireValid(isTextAttachment(file), '当前接口不支持此附件格式，请转换为文本、PDF 或 Office 文档');
    body = decode(bytes, true);
    requireValid(!/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(body), '不是可读取的文本或文件已损坏');
    requireValid(body.length <= limit, '正文超过本地解析上限 200 万字符，未发送，请拆分文件');
  }
  requireValid(body.trim() && !/^【表格】$/.test(body.trim()), '没有可提取的文字，不支持图片 OCR');
  return body;
}
