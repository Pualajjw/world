import assert from 'node:assert/strict'
import test from 'node:test'
import { Text } from '@codemirror/state'
import { snapshotSelection, selectionQuoteBody } from '../vscode-selection-quote.js'

// Match the existing quote contract in UTF-16 offsets, including selections consisting only of LFs.
test('CodeMirror quotes match textarea ranges and quoted text at every boundary', () => {
  for (const source of ['', '\n\n', '\n第一行\n\n\n😀\n\n', 'a\nb\n c \n\n\nz']) {
    const doc = Text.of(source.split('\n'))
    for (let from = 0; from <= source.length; from++) for (let to = from; to <= source.length; to++) {
      const selection = snapshotSelection(doc, from, to)
      if (from === to) { assert.equal(selection, null); continue }
      const text = source.slice(from,to).replace(/\n+$/, '')
      assert.deepEqual(selection, { from:doc.lineAt(from).number, to:doc.lineAt(from + text.length).number, text, truncated:false })
      assert.equal(selectionQuoteBody(selection), selectionQuoteBody({text:source.slice(from,to)}))
    }
  }
})

test('never flatten a large selection; bound the quote but keep its full trimmed line range', () => {
  for (const content of ['x'.repeat(20000), 'x'.repeat(19999)+'\ny', 'z'.repeat(210000)]) {
    const doc = Text.of(['start', ...content.split('\n'), ...Array(100000).fill('')])
    let lookups = 0
    const probe = { lineAt:pos => doc.lineAt(pos), line:n => { lookups++; return doc.line(n) },
      sliceString(from, to) { assert.ok(to-from <= 20000); return doc.sliceString(from,to) } }
    const selected = snapshotSelection(probe, 6, doc.length)
    assert.ok(lookups < 25, 'skip long blank suffix via the line index')
    assert.equal(selected.text, content.slice(0,20000)); assert.equal(selected.to, 1+content.split('\n').length)
    assert.equal(selected.truncated, content.length > 20000)
    assert.equal(selectionQuoteBody(selected), content.length <= 20000 ? content : content.slice(0,20000)+'\n…（已截断，完整内容见文件）')
  }
})
