// Kept separate from settings and messages so conversation saves cannot overwrite the log.
const KEY = 'operationLog';
const LIMIT = 1000;
const compact = (s,n) => String(s || '').replace(/\s+/g,' ').trim().slice(0,n);

export function operation(provider, call, status, workspace) {
  const command = call.command?.trim().match(/^[\w.-]+(?=\s|$)/)?.[0];
  const detail = call.tool === 'run_command' ? command || '命令' :
    call.path || call.changes?.map(c => c.path).join(', ');
  return {
    time:new Date().toISOString(), provider:compact(provider,50), tool:compact(call.tool,40),
    status:compact(status,20), workspace:compact(workspace,300), detail:compact(detail,240)
  };
}

export async function readOperations(storage = chrome.storage.local) {
  const data = await storage.get(KEY);
  return data[KEY] || [];
}

export function appendOperation(row, storage = chrome.storage.local, locks = navigator.locks) {
  return locks.request(KEY, async () => {
    const rows = await readOperations(storage);
    await storage.set({[KEY]:[...rows,row].slice(-LIMIT)});
  });
}

export async function importOperations(rows, storage = chrome.storage.local, locks = navigator.locks) {
  if (!Array.isArray(rows) || !rows.length || rows.length > LIMIT) throw new Error('旧日志格式不正确');
  return locks.request(KEY, async () => {
    const current = await readOperations(storage);
    const same = (row,r) => Object.keys(row).every(k => r[k] === row[k]);
    const incoming = rows.filter(row=>!current.some(r=>same(row,r)));
    if (current.length + incoming.length > LIMIT) throw new Error('日志空间不足，保留旧记录');
    if (incoming.length) await storage.set({[KEY]:[...incoming,...current]});
    const saved = await readOperations(storage);
    const verified = rows.map(row=>saved.find(r=>same(row,r)));
    if (verified.some(r=>!r)) throw new Error('旧日志校验失败');
    return verified;
  });
}

export function renderOperations(rows) {
  return rows.slice().reverse().map(r => [
    r.time.endsWith('Z') ? new Date(r.time).toLocaleString() : r.time,
    r.provider, r.tool, r.status, r.detail, r.workspace
  ].filter(Boolean).join(' · ')).join('\n\n') || '暂无操作记录';
}
