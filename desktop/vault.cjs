const {createHash} = require('node:crypto')
const MiB = 1024 ** 2
function verify(ref, base64) {
  const bytes = Buffer.from(base64, 'base64')
  if (!bytes.length || bytes.length > 12 * MiB || ref.size !== bytes.length ||
      createHash('sha256').update(bytes).digest('hex') !== ref.sha256)
    throw Error('附件完整性校验失败，请重新选择原文件')
}

module.exports = function vault(db, safeStorage) {
  db.exec('CREATE TABLE IF NOT EXISTS attachments(hash TEXT PRIMARY KEY, data BLOB NOT NULL)')
  const get = db.prepare('SELECT data FROM attachments WHERE hash=?')
  return {
    read(ref) {
      const row = get.get(ref.sha256)
      if (!row) throw Error('本机缺少附件（备份不含原件），请重新选择原文件')
      const base64 = safeStorage.decryptString(Buffer.from(row.data))
      verify(ref, base64)
      return base64
    },
    // Invoked inside the same transaction as the conversation write.
    sync(conversations, files = []) {
      const live = new Set()
      for (const c of conversations) for (const m of c.messages)
        for (const ref of m.attachments || []) live.add(ref.sha256)
      for (const {hash} of db.prepare('SELECT hash FROM attachments').all())
        if (!live.has(hash)) db.prepare('DELETE FROM attachments WHERE hash=?').run(hash)
      for (const f of files) {
        verify(f, f.base64)
        if (!live.has(f.sha256)) throw Error('附件没有关联会话')
        db.prepare('INSERT OR REPLACE INTO attachments VALUES (?,?)')
          .run(f.sha256, safeStorage.encryptString(f.base64))
      }
      if (files.length && db.prepare('SELECT sum(length(data)) AS n FROM attachments').get().n > 512 * MiB)
        throw Error('本机加密附件已达 512 MiB，请清理旧会话后重试')
    }
  }
}
