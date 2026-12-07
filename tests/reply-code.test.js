import test from 'node:test'
import assert from 'node:assert/strict'
import { renderReply, resolveReplyPath } from '../reply-code.js'

test('reply text, inline code and Markdown links produce one editor destination per reference', () => {
  const html = renderReply('看w_main.srw、`w_main.srw:120`、第 120 行、w_main、easypj、[定义](src/main.js:3:9)。', '/workspace/main.pbl/w_home.srw', ['easypj'])
  assert.equal((html.match(/data-world-code=/g) || []).length, 6)
  assert.match(html, /data-world-code="w_main.srw" data-line="120" data-column="1"/)
  assert.match(html, /data-world-code="" data-line="120"/)
  assert.match(html, /data-world-code="src\/main.js" data-line="3" data-column="9">定义/)
  assert.match(renderReply('E:\\工程\\main.pbl\\w_main.srw:9'), /data-world-code="E:\/工程\/main.pbl\/w_main.srw"/)
  assert.match(renderReply('`E:\\My Project\\目录 (1)\\w_main.srw:9`'), /data-world-code="E:\/My Project\/目录 \(1\)\/w_main.srw"/)
})

test('external links, code blocks and rejected URLs keep their own Markdown semantics', () => {
  const html = renderReply('[w_main.srw](https://example.org/w_main.srw) https://example.org/w_main.srw:20\n\n```pb\nw_main.srw:20\n```\n\n第 12 行 <img src=x> [x](javascript:alert(1)) [y](file:///x.srw) 12:30')
  assert.equal((html.match(/<a /g) || []).length, 1)
  assert.match(html, /href="https:\/\/example.org\/w_main.srw" target="_blank" rel="noopener noreferrer"/)
  assert.doesNotMatch(html, /data-world-code|<img/)
  assert.match(html, /<pre><code class="language-pb">w_main.srw:20/)
})

test('local line references, relative paths, PB siblings and ambiguous basenames resolve in the captured workspace', async () => {
  const origin = {root:'E:/PB', path:'src/one.pbl/w_main.srw'}
  const objects = async () => ['src/one.pbl/n_helper.sru','src/two.pbl/n_helper.sru']
  const files = async () => ({files:[{path:'a/main.js'},{path:'b/main.js'}]})
  const resolve = ref => resolveReplyPath(ref, origin, objects, files)
  assert.equal(await resolve(''), 'E:/PB/src/one.pbl/w_main.srw')
  assert.equal(await resolve('W_MAIN'), await resolve(''))
  assert.equal(await resolve('../two.pbl/w_other.srw'), 'E:/PB/src/two.pbl/w_other.srw')
  assert.equal(await resolve('src/main.js'), 'E:/PB/src/main.js')
  assert.equal(await resolve('n_helper'), 'E:/PB/src/one.pbl/n_helper.sru')
  await assert.rejects(resolve('main.js'), /多个 main.js/)
  await assert.rejects(resolve('missing.js'), /未找到/)
})
