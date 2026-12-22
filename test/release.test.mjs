import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildBank } from '../server/bank.mjs'

const content=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8')

test('the release includes the necessary rights statements and 23 credited sound sources',()=>{
  assert.equal(JSON.parse(content('package.json')).license,'MIT')
  assert.match(content('LICENSE'),/MIT License/)
  assert.match(content('LICENSES/CC0-1.0.txt'),/CC0 1.0 Universal/)
  const {sources,index}=buildBank()
  assert.equal(sources.length,23)
  assert.equal(new Set(sources.map(s=>s.id)).size,sources.length)
  assert.ok(content('docs/instruments.md').includes(index.sha256))
  for(const source of sources) {
    const url=new URL(source.url)
    assert.equal(url.origin,'https://raw.githubusercontent.com')
    assert.match(url.pathname,/\/[0-9a-f]{40}\//)
    assert.match(source.sha256,/^[0-9a-f]{64}$/)
    assert.equal(source.license,'CC0-1.0')
    assert.ok(source.bytes>0)
  }
})
