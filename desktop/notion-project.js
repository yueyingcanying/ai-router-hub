import { api, pageIds } from './notion.js';
import { defangToolTags } from './bridge-client.js';

const plain = spans => (spans || []).map(s => s.plain_text || '').join('');
const clean = s => defangToolTags(s).replace(/\s+/g,' ').trim();
const key = id => pageIds(id)[0];
const titleOf = p => clean(plain(Object.values(p.properties || {}).find(v => v.type === 'title')?.title)) || '未命名';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export function reader(token, {request = fetch, signal, delay = 350} = {}) {
  let next = 0;
  return async function read(path, body) {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      if (Date.now() < next) await sleep(next - Date.now());
      signal?.throwIfAborted();
      next = Date.now() + delay;
      try {
        const data = await api(path, token, request, body, body ? 'POST' : 'GET');
        signal?.throwIfAborted();
        if (data.archived || data.in_trash) throw new Error('页面已归档或移入回收站');
        return data;
      } catch (err) {
        if (!err.retryAfter || attempt >= 3) throw err;
        next = Date.now() + err.retryAfter * 1000;
      }
    }
  };
}

export async function* all(read, path, body) {
  let cursor;
  do {
    const result = body
      ? await read(path, {...body, page_size:100, start_cursor:cursor})
      : await read(path + '?page_size=100' + (cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''));
    if (!Array.isArray(result.results) || (result.has_more && (!result.next_cursor || result.next_cursor === cursor)))
      throw new Error('Notion 分页不完整，请刷新');
    yield* result.results;
    cursor = result.has_more && result.next_cursor;
  } while (cursor);
}

export async function projectList(input, token, options) {
  const read = reader(token, options);
  const projects = [];
  const journalParents = new Set();
  function addPage(id, page) {
    const title = titleOf(page);
    if (title !== JOURNAL_TITLE) projects.push({id,title});
    else if (page.parent?.page_id) journalParents.add(key(page.parent.page_id));
  }
  if (input.trim()) {
    for (const id of pageIds(input)) {
      try { addPage(id, await read('pages/' + id)); }
      catch (err) {
        options?.signal?.throwIfAborted();
        projects.push({id,title:err.message,disabled:true});
      }
    }
  } else {
    for await (const p of all(read, 'search', {filter:{property:'object',value:'page'}}))
      if (!p.archived && !p.in_trash) addPage(key(p.id),p);
  }
  for (const item of projects)
    if (!item.disabled && journalParents.has(item.id)) item.hasJournal = true;
  if (!projects.length && journalParents.size)
    throw new Error('日志页由主项目管理，请在设置中添加它的上级项目首页链接。');
  return projects;
}

function properties(meta) {
  const fields = [];
  for (const [name,p] of Object.entries(meta.properties || {})) {
    const value = p[p.type];
    if (value == null) continue;
    let text;
    switch (p.type) {
      case 'status': case 'select': text = value.name; break;
      case 'multi_select': text = value.map(v => v.name).join('、'); break;
      case 'date': text = [value.start,value.end].filter(Boolean).join('–'); break;
      case 'checkbox': text = value ? '是' : '否'; break;
      case 'rich_text': text = plain(value); break;
      case 'number': text = String(value); break;
    }
    if (text) fields.push(clean(name + '：' + text));
  }
  return fields;
}

// Rank excerpts across the whole page, retaining a sample for each major topic.
export function summarize(lines, root) {
  const topics = [
    /目标|愿景|定位|范围|概述|objective|goal/i,
    /进度|状态|里程碑|当前|已完成|progress|status/i,
    /风险|阻塞|阻碍|待定|问题|延期|blocker|risk/i,
    /下一步|待办|优先|任务|截止|计划|next|todo/i,
    /验收|交付|标准|acceptance/i,
    /决策|限制|约束|基线|规范|架构|decision/i
  ];
  const sections = [], selected = new Set(), picks = new Map();
  let heading = '', done = 0, todo = 0;
  const keySections = new Map();
  const candidates = lines.flatMap(line => line.heading || line.text.length < 140 ? [line] :
    line.text.split(/(?<=[。！？；])|(?<=\. )/u).filter(Boolean).map((text,i)=>({...line,text,checked:i ? undefined : line.checked})));
  for (const line of candidates) {
    if (line.heading) { heading = line.text; sections.push(heading); continue; }
    if (line.checked === true) done++;
    if (line.checked === false) todo++;
    const text = (heading ? heading + ' · ' : '') + line.text;
    if (!selected.size) selected.add(text);
    if (heading && topics.some(pattern=>pattern.test(heading)) && !keySections.has(heading))
      keySections.set(heading,text);
    if (/^(?:风险|阻塞|阻碍|延期|验收条件|关键决策|截止日期|blocker|risk)\s*[:：]/i.test(line.text))
      selected.add(text);
    topics.forEach((pattern,i) => {
      const score = (pattern.test(line.text) ? (pattern.test(line.text.split(/[：:]/)[0]) && /[：:]/.test(line.text) ? 3 : 2) : 0) + Number(pattern.test(heading)) +
        Number(i === 3 && line.checked === false) + 4 * Number(i === 1 && /^\[进度 /.test(line.text));
      if (score > (picks.get(i)?.score || 0)) picks.set(i,{text,score});
    });
  }
  for (const {text} of picks.values()) selected.add(text);
  for (const text of keySections.values()) selected.add(text);
  const clip = (s,n) => s.length > n ? s.slice(0,n) + '…' : s;
  const parts = [];
  if (todo + done) parts.push('复选框待办 ' + todo + ' / 已勾选 ' + done);
  if (sections.length) parts.push('章节 ' + [...new Set(sections)].map(s=>clip(s,48)).join('、'));
  const ids = [...new Set(lines.flatMap(l => l.text.match(/\b[A-Z]{2,12}-\d+\b/g) || []))];
  if (ids.length) parts.push('编号 ' + ids.join(' '));
  for (const s of selected) parts.push(clip(s, root ? 155 : 80));
  const omitted = candidates.filter(l=>!l.heading).length - selected.size;
  if (omitted > 0) parts.push('另有 ' + omitted + ' 条未摘录');
  return parts.join(' ｜ ');
}

export const JOURNAL_TITLE = '10｜AI 每日工作日志';

export async function scanJournal(read, journal) {
  const entries = [], checked = [], existing = new Set();
  for await (const b of all(read, 'blocks/' + journal.id + '/children')) {
    if (b.archived || b.in_trash || b.type !== 'to_do') continue;
    const body = plain(b.to_do.rich_text);
    existing.add(body);
    if (b.to_do.checked === true) { checked.push(b.id); continue; }
    entries.push('- ' + (defangToolTags(body).trim() || '（空记录）'));
  }
  return {existing, checked:checked.join(','), text:'[小洞尚未汇总的工作记录 · ' + entries.length + ' 条，跨日期]\n' +
    (entries.join('\n') || '暂无未勾选记录。')};
}

export async function verifyJournal(read, root, journal) {
  const page = await read('pages/' + journal.id);
  if (key(page.id) !== journal.id || titleOf(page) !== JOURNAL_TITLE ||
      !page.parent?.page_id || key(page.parent.page_id) !== root || page.archived || page.in_trash)
    throw new Error('日志页名称或所属项目已变化，请刷新项目。');
}

export async function buildProject(rootId, token, options = {}) {
  const read = reader(token, options);
  const pages = [], rows = [], seen = new Set(), warnings = new Set();
  const root = key(rootId);
  const roots = [root];
  let journal = null;
  const meta = await read('pages/' + root);
  if (titleOf(meta) === JOURNAL_TITLE) throw new Error('请选择日志页的上级项目首页。');
  const warn = (page,reason) => warnings.add(page.title + ' · ' + reason);
  async function visit(id, title, depth, data) {
    if (seen.has(id)) return;
    seen.add(id);
    let code = id.slice(-8);
    if (pages.some(p => p.code === code)) code = id;
    const page = {id,code,title,depth};
    pages.push(page);
    options.onProgress?.(pages.length,title);
    const fields = data ? properties(data) : [];
    const lines = [];
    const children = [];
    async function blocks(parent) {
      for await (const b of all(read,'blocks/' + parent + '/children')) {
        if (b.archived || b.in_trash) continue;
        const value = b[b.type] || {};
        if (b.type === 'child_page' || b.type === 'child_database') {
          const title = clean(value.title || '未命名');
          if (title === JOURNAL_TITLE) {
            if (parent === root && b.type === 'child_page') {
              if (journal) throw new Error('存在多个同名日志页，请先消除歧义。');
              journal = {id:key(b.id),title};
            }
            continue;
          }
          children.push({id:key(b.id),title,db:b.type === 'child_database'});
          continue;
        }
        if (b.type === 'link_to_page') { warn(page,'外部页面链接未跟随'); continue; }
        if (b.type === 'synced_block' && value.synced_from) { warn(page,'未展开外部同步块'); continue; }
        let text = clean(plain(value.rich_text || value.caption));
        if (b.type === 'table_row') text = clean(value.cells.map(plain).join(' | '));
        if (b.type === 'unsupported' || ['pdf','file','audio','video','image','embed','code'].includes(b.type))
          warn(page,'含未分析的附件、代码或特殊块');
        if (!text && b.type === 'equation') text = clean(value.expression || '');
        if (text && b.type !== 'code') lines.push({text,heading:b.type.startsWith('heading_'),checked:value.checked});
        if (b.has_children) await blocks(key(b.id));
      }
    }
    try { await blocks(id); } catch (error) { throw new Error(title + ' · ' + error.message); }
    const summary = [...fields.map(s=>s.length > 140 ? s.slice(0,140)+'…' : s),summarize(lines,depth === 0)].filter(Boolean).join(' ｜ ');
    rows.push('  '.repeat(depth) + code + ' ' + title + (summary ? '\n' + '  '.repeat(depth+1) + summary : ''));
    for (const child of children) {
      if (!child.db) { await visit(child.id,child.title,depth+1); continue; }
      rows.push('  '.repeat(depth+1) + '▸ ' + child.title + '（数据库）');
      const db = await read('databases/' + child.id);
      if (!db.data_sources?.length) warn(page,child.title + ' 未返回数据源');
      for (const src of db.data_sources || []) {
        for await (const item of all(read,'data_sources/' + key(src.id) + '/query',{})) {
          if (!item.archived && !item.in_trash && item.object === 'page')
            await visit(key(item.id),titleOf(item),depth+2,item);
        }
      }
    }
  }
  rows.push('[主项目 · 每日日志唯一目标]');
  await visit(root,titleOf(meta),0,meta);
  for (const id of new Set((options.related || []).map(key))) {
    if (id === root || id === journal?.id) continue;
    if (seen.has(id)) {
      roots.push(id);
      continue;
    }
    const related = await read('pages/' + id);
    if (titleOf(related) === JOURNAL_TITLE) continue;
    roots.push(id);
    rows.push('[关联项目 · 只读]');
    await visit(id,titleOf(related),0,related);
  }
  let pending;
  if (journal) {
    rows.push('[日志位置] ' + pages[0].title + ' / ' + JOURNAL_TITLE + '（仅追加）');
    await verifyJournal(read,root,journal);
    pending = await scanJournal(read,journal);
  }
  const base = '[Notion 所选项目摘要与子目录 · ' + pages.length + ' 页 · 重点摘录，细节按页码核对]\n' +
    rows.join('\n') + (warnings.size ? '\n[覆盖提示] ' + [...warnings].join('；') : '');
  const text = base + '\n\n' + (pending?.text || '[未找到直属子页「10｜AI 每日工作日志」，当前项目仅可读取，无法核对未汇总日志。]');
  return {root,roots,pages,base,text,journal,checked:pending?.checked,created:Date.now()};
}
