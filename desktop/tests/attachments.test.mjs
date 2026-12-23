import test from 'node:test'
import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {checkBatch,readAttachment} from '../attachments.js'
import vault from '../vault.cjs'

test('attachment limits apply to the entire draft before reading bytes',()=>{
  const max={size:12*1024**2}
  checkBatch([max,max])
  assert.throws(()=>checkBatch([max,max,{size:1}]),/24 MiB/)
  assert.throws(()=>checkBatch(Array(11).fill({size:1})),/10/)
  assert.throws(()=>checkBatch([{size:0}]),/为空/)
})
test('bad PNG CRC and spoofed image MIME fail before decoding',async()=>{
  const bytes=readFileSync(new URL('../audit/fixtures/sample.png',import.meta.url))
  await assert.rejects(readAttachment(new File([bytes],'a.png',{type:'image/jpeg'})),/格式不符/)
  bytes[40]^=1
  await assert.rejects(readAttachment(new File([bytes],'a.png',{type:'image/png'})),/损坏/)
})
test('shared hash survives deleting one conversation, corrupt data refused, last reference collected',()=>{
  const db=new DatabaseSync(':memory:')
  const v=vault(db,{encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()})
  const ref={size:3,sha256:createHash('sha256').update('abc').digest('hex')}
  const data={...ref,base64:'YWJj'}
  const c={messages:[{attachments:[ref]}]}
  v.sync([c,c],[data,data])
  assert.equal(db.prepare('select count(*) n from attachments').get().n,1)
  v.sync([c])
  assert.equal(v.read(ref),data.base64)
  db.prepare('update attachments set data=?').run(Buffer.from('YWJk'))
  assert.throws(()=>v.read(ref),/校验/)
  v.sync([])
  assert.throws(()=>v.read(ref),/缺少/)
  db.close()
})
