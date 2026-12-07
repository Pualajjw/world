// Run directly with Node. Measure the Git service, not the editor's paint time.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createGitFixture } from './git-fixture.js'
import { createIndexReader } from '../git-index-reader.js'

const f = await createGitFixture()
try {
  const path = 'window.srw', data = Buffer.concat(Array(40_000).fill(Buffer.from('2f2f20d6d0cec4b2e2cad40d0a','hex')))
  await writeFile(join(f.root,path), data); await f.git('add','--',path)
  const full = [], conditional = []
  function measured(samples) {
    return async (path, knownBlob) => {
      const start = performance.now(), result = await f.call('index-base',{path, knownBlob})
      samples.push({ms:performance.now()-start, bytes:Buffer.byteLength(JSON.stringify(result))}); return result
    }
  }
  const fetch = measured(full), read = createIndexReader(measured(conditional))
  const expected = (await fetch(path)).source; assert.equal(await read(path),expected)
  const cold = {full:full.pop(), conditional:conditional.pop()}
  for (let i=0; i<12; i++) {
    const legacy = async () => assert.equal((await fetch(path)).source,expected)
    const cached = async () => assert.equal(await read(path),expected)
    for (const run of i%2 ? [cached,legacy] : [legacy,cached]) await run()
  }
  const summary = samples => {
    const ms = samples.map(s=>s.ms).sort((a,b)=>a-b)
    return { medianMs:Math.round((ms[5]+ms[6])/2), totalJsonBytes:samples.reduce((sum,s)=>sum+s.bytes,0) }
  }
  assert.ok(conditional.every(s=>s.bytes<150))
  console.log(JSON.stringify({fileBytes:data.length, cold, warmReads:12, full:summary(full), conditional:summary(conditional)},null,2))
} finally { await f.dispose() }
