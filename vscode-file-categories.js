import React from 'react'
import { worldConfirm } from './world-confirm.js'

const h = React.createElement
const changedEvent = 'world-vscode-file-categories-changed'

function readCategories(key) {
  const groups = JSON.parse(localStorage.getItem(key) || '[]')
  if (!Array.isArray(groups) || !groups.every(group => typeof group?.id === 'string' &&
    typeof group.name === 'string' && Array.isArray(group.files) && group.files.every(path => typeof path === 'string'))) {
    throw Error('分类记录格式无效')
  }
  return groups
}

function action(label, icon, onClick) {
  return h('button', { type: 'button', className: 'world-vscode-sidebar-act', title: label, 'aria-label': label, onClick }, icon)
}

export const FileCategories = React.memo(function FileCategories({ storageKey, actions, FolderIcon, FileIcon, Twist, AddIcon, baseName, samePath }) {
  const [groups, setGroups] = React.useState([])
  const [expanded, setExpanded] = React.useState(false)
  const [open, setOpen] = React.useState(new Set())
  const [editing, setEditing] = React.useState(null)
  const [target, setTarget] = React.useState(null)
  const [error, setError] = React.useState('')

  React.useEffect(() => {
    const reload = () => {
      try { setGroups(readCategories(storageKey)) }
      catch (err) { setError(`无法读取文件归类：${err.message}`) }
    }
    const localChange = event => { if (event.detail === storageKey) reload() }
    const storageChange = event => { if (event.key === storageKey || event.key === null) reload() }
    reload()
    window.addEventListener(changedEvent, localChange)
    window.addEventListener('storage', storageChange)
    return () => {
      window.removeEventListener(changedEvent, localChange)
      window.removeEventListener('storage', storageChange)
    }
  }, [storageKey])

  function change(update) {
    try {
      const current = readCategories(storageKey), next = update(current)
      if (next !== current) {
        localStorage.setItem(storageKey, JSON.stringify(next))
        window.dispatchEvent(new CustomEvent(changedEvent, { detail: storageKey }))
      }
      setError('')
      return true
    } catch (err) { setError(`无法保存文件归类：${err.message}`); return false }
  }

  function edit(group) {
    setExpanded(true)
    setEditing({ id: group?.id || '', name: group?.name || '' })
    setError('')
  }
  function saveName(event) {
    event.preventDefault()
    const name = editing.name.trim()
    if (!name) { setError('请输入分类目录名。'); return }
    const id = editing.id || crypto.getRandomValues(new Uint32Array(4)).join('-')
    const saved = change(current => {
      if (current.some(group => group.id !== id && group.name === name)) throw Error('已有同名分类目录。')
      if (editing.id) return current.map(group => group.id === id ? { ...group, name } : group)
      return [...current, { id, name, files: [] }]
    })
    if (saved) { setEditing(null); setOpen(prev => new Set(prev).add(id)) }
  }
  async function remove(group) {
    if (await worldConfirm({ title: '删除分类目录', message: `删除「${group.name}」及其中的文件引用？`,
      detail: '原文件会保留在原位置。', confirmLabel: '删除目录', danger: true })) {
      change(current => current.filter(item => item.id !== group.id))
    }
  }
  function drop(event, id) {
    const path = actions.current.classificationPath(event.dataTransfer, true)
    setTarget(null)
    if (!path) return
    event.preventDefault(); event.stopPropagation()
    if (change(current => current.map(group => group.id === id && !group.files.some(file => samePath(file, path))
      ? { ...group, files: [...group.files, path] } : group))) setOpen(prev => new Set(prev).add(id))
  }

  const form = editing && h('form', { className: 'world-category-form', onSubmit: saveName,
    onKeyDown: event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault(); event.stopPropagation(); setEditing(null); setError('')
      }
    } },
    h('input', { key: editing.id, className: 'world-vscode-picker-input', autoFocus: true, 'aria-label': '分类目录名', placeholder: '分类目录名',
      value: editing.name, onFocus: e => e.target.select(), onChange: e => setEditing({ ...editing, name: e.target.value }) }),
    h('button', { type: 'submit', className: 'world-vscode-sidebar-act', title: '保存目录名', 'aria-label': '保存目录名' }, '✓'),
    action('取消编辑', '×', () => { setEditing(null); setError('') }))

  function fileRow(group, path) {
    function removeReference() {
      change(current => current.map(item => item.id === group.id
        ? { ...item, files: item.files.filter(file => file !== path) } : item))
    }
    return h('div', { key: path, className: 'world-category-row' },
      h('button', { type: 'button', className: 'world-vscode-root-entry', title: path,
        onClick: () => actions.current.openClassifiedFile(path) },
        h(FileIcon), h('span', { className: 'world-vscode-file-name' }, baseName(path))),
      action(`移除引用 ${baseName(path)}`, '×', removeReference))
  }

  function groupRow(group) {
    const isOpen = open.has(group.id)
    const toggle = () => setOpen(prev => {
      const next = new Set(prev)
      if (!next.delete(group.id)) next.add(group.id)
      return next
    })
    const heading = h('div', { className: 'world-category-row' },
      h('button', { type: 'button', className: 'world-vscode-root-entry', title: group.name, 'aria-expanded': isOpen, onClick: toggle },
        h(Twist, { open: isOpen }), h(FolderIcon, { open: isOpen }), h('span', { className: 'world-vscode-file-name' }, group.name)),
      action(`重命名 ${group.name}`, '✎', () => edit(group)), action(`删除目录 ${group.name}`, '×', () => void remove(group)))
    return h('div', { key: group.id, className: target === group.id ? 'world-category-target' : undefined,
      onDragOver: event => {
        if (!actions.current.classificationPath(event.dataTransfer, false)) return
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setTarget(group.id)
      },
      onDragLeave: event => { if (!event.currentTarget.contains(event.relatedTarget)) setTarget(null) },
      onDrop: event => drop(event, group.id) },
      editing?.id === group.id ? form : heading,
      isOpen && h('div', { className: 'world-category-files' }, group.files.length ? group.files.map(path => fileRow(group, path))
        : h('div', { className: 'world-vscode-tree-note' }, '将打开的文件标签拖到此目录。')))
  }

  return h('section', { className: 'world-vscode-roots', 'aria-label': '文件归类' },
    h('div', { className: 'world-vscode-roots-head' },
      h('button', { type: 'button', className: 'world-category-title', 'aria-expanded': expanded,
        onClick: () => setExpanded(!expanded) }, '文件归类'),
      action('新建分类目录', h(AddIcon), () => edit(null))),
    expanded && h(React.Fragment, null,
      editing?.id === '' && form,
      error && h('div', { className: 'world-vscode-error', role: 'alert' }, error),
      !groups.length && !editing && h('div', { className: 'world-vscode-tree-note' }, '点 ＋ 新建分类目录。'),
      groups.map(groupRow)))
})
