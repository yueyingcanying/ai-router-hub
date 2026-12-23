import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import electron from 'electron'
test('Hub Electron composer → encrypted storage → loopback JSON → restart, retry and deletion',()=>{
  const profile=mkdtempSync(join(tmpdir(),'hub-check-'))
  try {
    for(const phase of ['--first','--retry']){
      const r=spawnSync(electron,['tests/hub-window.cjs',phase,...(process.env.HUB_TEST_ASAR==='1'?['--asar']:[]),profile],{encoding:'utf8',timeout:55000})
      console.log(r.stdout)
      assert.equal(r.status,0,r.stderr)
      assert.match(r.stdout,/"verified":true/)
    }
  } finally { rmSync(profile,{recursive:true,force:true,maxRetries:5}) }
})
