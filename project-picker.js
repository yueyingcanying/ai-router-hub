import { buildProject, projectList, reader, scanJournal, verifyJournal } from './notion-project.js';

export function projectPicker(config) {
  const byId = id => document.getElementById(id);
  const panel = byId('projectPanel'), select = byId('projectSelect');
  const refresh = byId('projectRefresh'), reload = byId('projectReload');
  const details = byId('projectDetails'), status = byId('projectStatus'), preview = byId('projectPreview');
  const related = byId('relatedProjects');
  const add = byId('addRelated');
  const selected = new Set();
  let projects = [];
  let controller, snapshot, busy = false;
  function renderRelated() {
    if (!projects.length) return;
    related.replaceChildren();
    add.replaceChildren(new Option('＋ 添加关联项目…',''));
    for (const item of projects) {
      if (item.disabled || item.id === select.value) continue;
      if (!selected.has(item.id)) {
        add.add(new Option(item.title + ' · ' + item.id.slice(-8),item.id));
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn-secondary btn-sm';
      button.textContent = item.title + ' ×';
      button.title = '移除关联项目 ' + item.title;
      button.onclick = () => { selected.delete(item.id); return update(false); };
      related.append(button);
    }
  }
  function controls() {
    select.disabled = reload.disabled = busy;
    refresh.disabled = busy || !select.value;
    add.disabled = busy || !select.value || add.options?.length === 1;
    for (const button of related.children || []) button.disabled = busy;
  }
  function reset() {
    controller?.abort();
    snapshot = null;
    config.invalidate();
    preview.textContent = '';
    details.open = false;
  }
  function close() {
    reset();
    config.toggle.checked = false;
    panel.classList.add('hidden');
    select.replaceChildren();
    selected.clear();
    projects = [];
    related.replaceChildren?.();
    add.replaceChildren?.();
  }
  async function update(list) {
    reset();
    panel.classList.remove('hidden');
    controller = new AbortController();
    const signal = controller.signal;
    const {input, token} = config.settings();
    try {
      if (list) {
        const previous = select.value;
        related.replaceChildren();
        add.replaceChildren();
        select.replaceChildren(new Option('请选择主项目…',''));
        controls();
        status.textContent = '正在获取项目列表…';
        const items = await projectList(input, token, {signal});
        signal.throwIfAborted();
        projects = items;
        for (const item of items) {
          const option = new Option((item.hasJournal ? "【含工作日志】" : "") + item.title + ' · ' + item.id.slice(-8), item.id);
          option.disabled = Boolean(item.disabled);
          select.add(option);
        }
        const available = new Set(items.filter(p=>!p.disabled).map(p=>p.id));
        for (const id of selected) if (!available.has(id)) selected.delete(id);
        if (available.has(previous)) {
          select.value = previous;
          return update(false);
        }
        selected.clear();
        status.textContent = available.size ? '先选择主项目，再添加只读关联项目。' : '没有可选项目，请检查 Notion 连接权限。';
        return;
      }
      const id = select.value;
      selected.delete(id);
      if (!id) selected.clear();
      renderRelated();
      controls();
      if (!id) { status.textContent = '请选择项目'; return; }
      status.textContent = '正在读取最新内容…';
      const result = await buildProject(id,token,{signal,related:[...selected],onProgress:(n,title)=>{
        status.textContent = '正在扫描第 ' + n + ' 页 · ' + title;
      }});
      signal.throwIfAborted();
      config.activate(result.root, result.roots);
      snapshot = result;
      preview.textContent = result.text;
      status.textContent = (result.journal ? '已关联主项目日志' : '仅可读取 · 如需写日志，请将日志页的上级首页选为主项目') + ' · ' + new Date(result.created).toLocaleTimeString() + ' · ' + result.pages.length +
        ' 页 · ' + result.text.length + ' 字符 · 查看将发送的摘要和目录' +
        (result.text.includes('[覆盖提示]') ? '（有未分析内容）' : '');
    } catch (error) {
      if (!signal.aborted) {
        snapshot = null;
        status.textContent = '未生成摘要，已暂停发送。' + error.message;
      }
    }
  }
  async function forTurn(conv) {
    const current = snapshot;
    if (!current || current.root !== conv.projectRoot) throw new Error('请选择当前项目并等待扫描完成。');
    if (current.journal) {
      const {token} = config.settings();
      const signal = controller.signal;
      const read = reader(token,{signal});
      try {
        await verifyJournal(read,current.root,current.journal);
        const pending = await scanJournal(read,current.journal);
        signal.throwIfAborted();
        if (snapshot !== current) throw new Error('项目已切换');
        if (pending.checked !== current.checked) {
          // A roll-up may have changed Sprint and roadmap pages.
          await update(false);
          if (!snapshot || snapshot.root !== conv.projectRoot) throw new Error('正式项目页刷新失败，请重新选择项目。');
        } else {
          const text = current.base + '\n\n' + pending.text;
          if (current.text !== text) current.created = Date.now();
          current.text = text;
          preview.textContent = text;
          status.textContent = '已核对未汇总日志 · ' + text.length + ' 字符 · 查看摘要和目录';
        }
      } catch (err) {
        if (snapshot === current) {
          reset();
          status.textContent = '未能核对日志，请刷新摘要。' + err.message;
        }
        throw err;
      }
    }
    return this.index(conv);
  }
  add.onchange = () => {
    if (add.value) selected.add(add.value);
    return update(false);
  };
  select.onchange = () => {
    if (!select.value) return close();
    if (snapshot && selected.has(select.value)) selected.add(snapshot.root);
    return update(false);
  };
  refresh.onclick = () => update(false);
  reload.onclick = () => update(true);
  return {
    open:()=>update(true), close,
    setBusy(value) { busy = value; config.toggle.disabled = busy; controls(); },
    ready:()=>Boolean(snapshot),
    roots:()=>snapshot?.roots || [],
    forTurn,
    afterLog() {
      preview.textContent = '';
      status.textContent = '日志已记录，下次提问时自动核对。可点刷新摘要立即查看。';
    },
    index(conv) {
      if (!snapshot || conv.projectRoot !== snapshot.root) throw new Error('请先选择当前项目并等待摘要生成。');
      return {signal:controller.signal, root:snapshot.root, journal:snapshot.journal, created:snapshot.created, text:snapshot.text, pages:snapshot.pages.map(p => ({...p}))};
    }
  };
}
