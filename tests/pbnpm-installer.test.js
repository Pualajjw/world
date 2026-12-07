import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { createCatalog } from '../../pbpkg/catalog.js'
import { createPbnpmInstaller } from '../pbnpm-installer.js'

const pb = 'world-vscode-pb', localSource = '开发 pbpkg · 开发源'
function archive(name, version, path) {
  const payload = Buffer.from(JSON.stringify({ name, version, dsh: { bundle: { patch: './patch.yml' } } }))
  const header = Buffer.alloc(512); header.write('package/package.json'); header.write(payload.length.toString(8).padStart(11, '0'), 124); header[156] = 48
  const bytes = gzipSync(Buffer.concat([header, payload, Buffer.alloc(1536 - payload.length)]))
  return { bytes, row: { type: 'tgz', path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }
}

async function fixture(t, { editorName = '@local/dsh-world-vscode-pb', failEditorOnce = false, dev = true, inspect = () => ({ status: 'accepted' }) } = {}) {
  const parent = await realpath(tmpdir()), home = await mkdtemp(join(parent, 'pbnpm-catalog-'))
  t.after(async () => { assert.equal(dirname(home), parent); assert.match(basename(home), /^pbnpm-catalog-/); await rm(home, { recursive: true, force: true }) })
  const main = archive('@local/dsh-pbnpm', '0.8.5', 'p/pbnpm/pbnpm-0.8.5-win32-x86.tgz')
  const editor = archive(editorName, '0.1.3', 'w/world-vscode-pb/world-vscode-pb-0.1.3-universal.tgz')
  const row = main.row, editorRow = editor.row
  const index = { schema: 1, packages: { pbd: { ...row, path: 'p/pbnpm-pbd/pbnpm-pbd-9.9.9-win32-x86.tgz' }, pbnpm: row, [pb]: editorRow } }
  const bytesIndex = Buffer.from(JSON.stringify(index)), cache = join(home, 'pbpkg/tarballs'), calls = [], bundles = dev ? [{ name: '@local/dsh-pbpkg', installed: true }] : []
  for (const pkg of [main, editor]) {
    await mkdir(dirname(join(home, pkg.row.path)), { recursive: true })
    await writeFile(join(home, pkg.row.path), pkg.bytes)
  }
  await writeFile(join(home, 'index.json'), bytesIndex)
  const devSource = { id: 'dev', name: '开发源', type: 'local', location: home, indexPath: 'index.json' }
  const catalog = createCatalog({ cacheDir: cache }, assert.fail, { get: async id => id === 'dev' && devSource })
  t.after(() => catalog.dispose())
  const service = createPbnpmInstaller({ home, profile: () => null, manager: () => ({ listBundles: () => bundles,
    inspect, installBundle: async (spec, opts) => {
      const { name, version } = opts.expected
      calls.push({ op: 'install', spec, opts })
      if (failEditorOnce && name === '@local/dsh-world-vscode-pb') {
        failEditorOnce = false
        throw new Error('fixture failure')
      }
      const installed = bundles.find(b => b.name === name)
      if (installed) installed.source = spec; else bundles.push({ name, installed: true, source: spec, version }); return { application: 'restart-required' }
    } }), pbpkg: async (op, args, signal) => { calls.push({ op, args }); return op === 'sources'
      ? { activeSourceId: 'official', sources: [{ id: 'official', type: 'git' }, devSource] }
      : catalog.prepare(args.path, signal, args.sourceId) },
    download: async path => { calls.push({ op: 'gitee', path }); return path === 'index.json' ? bytesIndex : path === row.path ? main.bytes : editor.bytes },
  }); t.after(() => service.dispose()); return { service, calls, bundles, home, row, editorRow }
}

test('prefers even an inactive local pbpkg source, confirms the version and actually resubmits a same-version reinstall', async t => {
  const { service, calls, row, editorRow } = await fixture(t)
  const plan = await service.call('prepare'); assert.deepEqual(plan.packages.map(p => [p.id, p.version, p.source]), [['pbnpm', '0.8.5', localSource], [pb, '0.1.3', localSource]])
  assert.deepEqual(calls.filter(c => c.op === 'prepare').map(c => c.args), [row, editorRow].map(r => ({ path: r.path, sourceId: 'dev' })))
  await assert.rejects(service.call('install', { token: plan.token }), /过期/)
  const confirm = { confirmed: true, token: plan.token }; await service.call('install', confirm)
  await assert.rejects(service.call('install', confirm), /过期/)
  const reinstall = await service.call('prepare'); assert.deepEqual(reinstall.packages.map(p => p.installedVersion), ['0.8.5', '0.1.3'])
  await service.call('install', { ...confirm, token: reinstall.token }); const applied = calls.filter(c => c.op === 'install')
  assert.deepEqual(applied.map(c => c.opts.enabled), [true, true, true, true]); assert.notEqual(applied[0].spec, applied[2].spec); assert.notEqual(applied[1].spec, applied[3].spec)
  assert.deepEqual(applied.slice(2).map(c => c.opts.expected), [{ name: '@local/dsh-pbnpm', version: '0.8.5' }, { name: '@local/dsh-world-vscode-pb', version: '0.1.3' }])
  assert.equal(calls.some(c => c.op === 'gitee'), false)
})
test('missing development TGZ uses the Gitee index, then downloads only the exact pbnpm archive after confirmation', async t => {
  const { service, calls, home, row } = await fixture(t); await rm(join(home, row.path))
  const plan = await service.call('prepare'); assert.deepEqual(plan.packages.map(p => p.source), ['Gitee 直连', localSource]); assert.equal(calls.at(-1).path, 'index.json')
  await service.call('install', { token: plan.token, confirmed: true })
  assert.deepEqual(calls.filter(c => c.op === 'gitee').map(c => c.path), ['index.json', row.path])
})
test('an archive for a different plugin fails verification without installing or silently changing source', async t => {
  const { service, calls } = await fixture(t, { editorName: '@local/dsh-pbnpm-pbd' }); const plan = await service.call('prepare')
  await assert.rejects(service.call('install', { token: plan.token, confirmed: true }), /更新包的名称/)
  assert.equal(calls.some(c => c.op === 'install' || c.op === 'gitee'), false)
})

test('reinstall preserves a disabled bundle; changing its state invalidates confirmation', async t => {
  const { service, calls, bundles } = await fixture(t)
  const bundle = { name: '@local/dsh-pbnpm', installed: true, enabled: false, version: '0.8.5' }; bundles.push(bundle)
  assert.equal((await service.call('info')).packages[0].enabled, false)
  const plan = await service.call('prepare'); assert.equal(plan.packages[0].enabled, false)
  const result = await service.call('install', { confirmed: true, token: plan.token })
  assert.equal(result.packages[0].enabled, false); assert.equal(calls.find(c => c.op === 'install').opts.enabled, false)
  const stale = await service.call('prepare'); bundle.enabled = true
  await assert.rejects(service.call('install', { confirmed: true, token: stale.token }), /状态已变化/)
  assert.equal(calls.filter(c => c.op === 'install').length, 2)
})
test('disabling pbnpm during inspection cannot be undone by the pending reinstall', async t => {
  const bundle = { name: '@local/dsh-pbnpm', installed: true, enabled: true, version: '0.8.5' }
  const { service, bundles, calls } = await fixture(t, { inspect: () => { bundle.enabled = false; return { status: 'accepted' } } })
  bundles.push(bundle)
  const plan = await service.call('prepare')
  await assert.rejects(service.call('install', { confirmed: true, token: plan.token }), /状态已变化/)
  assert.equal(calls.some(c => c.op === 'install'), false)
})
test('malformed development rows neither poison a valid sibling nor block Gitee fallback', async t => {
  const { service, calls, home, row, editorRow } = await fixture(t)
  const writeIndex = packages => writeFile(join(home, 'index.json'), JSON.stringify({ schema: 1, packages: { [pb]: editorRow, ...packages } }))
  const broken = { pathType: { ...row, path: 42 }, badHash: { ...row, path: row.path.replace('0.8.5','9.1.0'), sha256: '' },
    badSize: { ...row, path: row.path.replace('0.8.5','9.2.0'), size: 0 } }
  await writeIndex({ ...broken, pbnpm: row })
  const dev = await service.call('prepare'); assert.equal(dev.packages[0].source, '开发 pbpkg · 开发源'); assert.equal(dev.packages[0].version, '0.8.5')
  await service.call('install', { confirmed: true, token: dev.token }); assert.equal(calls.some(c => c.op === 'gitee'), false)
  await writeIndex(broken)
  const fallback = await service.call('prepare'); assert.equal(fallback.packages[0].source, 'Gitee 直连')
  await service.call('install', { confirmed: true, token: fallback.token })
  assert.deepEqual(calls.filter(c => c.op === 'gitee').map(c => c.path), ['index.json', row.path])
})
test('conflicting aliases for the selected archive still fail closed', async t => {
  const { service, calls, home, row } = await fixture(t)
  await writeFile(join(home, 'index.json'), JSON.stringify({ schema: 1, packages: { pbnpm: row, alias: { ...row, size: row.size + 1 } } }))
  await assert.rejects(service.call('prepare'), /索引存在冲突/)
  assert.equal(calls.some(c => c.op === 'gitee' || c.op === 'install'), false)
})

test('reports a partial installation and retries the pair using current state', async t => {
  const { service } = await fixture(t, { failEditorOnce: true, dev: false })
  const first = await service.call('prepare')
  await assert.rejects(service.call('install', { confirmed: true, token: first.token }), /pbnpm v0.8.5 已安装。world-vscode-pb 安装失败/)
  const retry = await service.call('prepare')
  assert.deepEqual(retry.packages.map(p => p.installedVersion), ['0.8.5', null])
  const result = await service.call('install', { confirmed: true, token: retry.token })
  assert.deepEqual(result.packages.map(p => p.installedVersion), ['0.8.5', '0.1.3'])
})
