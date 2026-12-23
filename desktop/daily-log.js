import { api } from './notion.js';
import { reader, scanJournal, verifyJournal, JOURNAL_TITLE } from './notion-project.js';

const states = new Set(['进行中','部分完成','待验收','已阻塞','未验证']);
const fields = {task_id:'任务',status:'状态',summary:'工作',files:'文件',evidence:'验证',issues:'问题',next_step:'下一步'};

export function prepareLog(call,index,provider,now=new Date()) {
  if (!index?.journal || index.journal.title !== JOURNAL_TITLE || !index.root || !provider)
    throw new Error('当前项目没有可用的专用日志页。');
  if (call.tool !== 'notion_log' || !states.has(call.status)) throw new Error('请使用规定的开发状态，不能自行标记已验收。');
  const parts = Object.entries(fields).map(([name,label])=>{
    const value = call[name]?.trim().replace(/\s+/g,' ');
    if (!value) throw new Error('日志缺少' + label + '（' + name + '）');
    return label + '：' + value;
  });
  const body = parts.join('\n');
  if (body.length > 1600) throw new Error('日志过长，请精简到 1600 字符以内。');
  const day = new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);
  const header = day + ' ' + now.toTimeString().slice(0,8) + ' · ' + provider + ' · ' + crypto.randomUUID();
  return {root:index.root, journalId:index.journal.id, day, body, text:header + '\n' + body};
}

export async function appendLog(draft,index,token,confirmed,options={}) {
  if (!confirmed || !draft || !index?.journal || draft.root !== index.root ||
      draft.journalId !== index.journal.id || draft.journalId === index.root)
    throw new Error('请确认当前项目的日志内容。');
  const read = reader(token,options);
  await verifyJournal(read,index.root,index.journal);
  const {existing} = await scanJournal(read,index.journal);
  for (const text of existing) {
    if (text === draft.text || (text.startsWith(draft.day + ' ') && text.endsWith('\n' + draft.body)))
      return {ok:true,result:'日志已存在，未重复追加。'};
  }
  // Recheck after potentially long pagination. No target or rich text comes from the model.
  await verifyJournal(read,index.root,index.journal);
  options.signal?.throwIfAborted();
  const result = await api('blocks/' + draft.journalId + '/children',token,options.request || fetch,{
    children:[{object:'block',type:'to_do',to_do:{
      checked:false,rich_text:[{type:'text',text:{content:draft.text}}]
    }}]
  });
  if (!result.results?.[0]?.id) throw new Error('未确认写入，请先核对日志页。');
  return {ok:true,result:'已追加未勾选的每日日志，等待小洞汇总。',id:result.results[0].id};
}
