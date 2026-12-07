import React from 'react'
import { MAX_TEXT_MATCHES } from './text-find.js'

const h = React.createElement

export function ReplaceToggleIcon({ open, size = 11 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 12 12', fill: 'none', 'aria-hidden': true },
    h('path', {
      d: open ? 'M2.6 4.4 6 7.8l3.4-3.4' : 'M4.4 2.6 7.8 6l-3.4 3.4',
      stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
    }))
}

export function ClearIcon({ size = 14 }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
    h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))
}

export function FindBar({ readOnly, count, findQuery, findIndex, findCase, findReplace, findReplacement, findInputRef, findReplaceInputRef,
  setFindQuery, setFindCase, setFindReplace, setFindReplacement, stepFind, replaceFound, closeFind }) {
  return h('div', {
    className: 'world-vscode-findbar', role: 'search', 'aria-label': '当前文件查找替换',
    onKeyDown: event => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFind() }
      else if (event.key === 'Enter') {
        event.preventDefault()
        if (event.target === findReplaceInputRef.current) replaceFound(event.ctrlKey || event.metaKey)
        else stepFind(event.shiftKey ? -1 : 1)
      }
    },
  },
    h('div', { className: 'world-vscode-search-box' },
      // 只读文件（含超大只读视图）永远替换不了：收起那个按钮，别展开一排点不动的控件
      readOnly ? null : h('button', { type: 'button', className: 'world-vscode-search-toggle', 'aria-label': '展开替换', 'aria-expanded': findReplace,
        onClick: () => setFindReplace(value => !value) }, h(ReplaceToggleIcon, { open: findReplace })),
      h('input', { ref: findInputRef, className: 'world-vscode-search-input', 'main-field': 'true', 'aria-label': '当前文件查找', placeholder: '查找当前文件',
        value: findQuery, spellCheck: false, onChange: event => setFindQuery(event.target.value) }),
      h('button', { type: 'button', className: `world-vscode-search-flag${findCase ? ' is-on' : ''}`, 'aria-label': '区分大小写',
        'aria-pressed': findCase, onClick: () => setFindCase(value => !value) }, 'Aa'),
      h('span', { className: 'world-vscode-find-count', role: 'status' }, findQuery
        ? count
          ? `${Math.max(0, findIndex) + 1}/${count}${count >= MAX_TEXT_MATCHES ? '+' : ''}`
          : '无匹配'
        : '输入查找内容'),
      h('button', { type: 'button', className: 'world-vscode-sidebar-act', 'aria-label': '上一处', disabled: !count, onClick: () => stepFind(-1) }, '↑'),
      h('button', { type: 'button', className: 'world-vscode-sidebar-act', 'aria-label': '下一处', disabled: !count, onClick: () => stepFind(1) }, '↓'),
      h('button', { type: 'button', className: 'world-vscode-sidebar-act', 'aria-label': '关闭当前文件查找', onClick: closeFind }, h(ClearIcon))),
    findReplace && !readOnly && h('div', { className: 'world-vscode-search-box' },
      h('input', { ref: findReplaceInputRef, className: 'world-vscode-search-input', 'aria-label': '当前文件替换为', placeholder: '替换为',
        value: findReplacement, spellCheck: false, onChange: event => setFindReplacement(event.target.value) }),
      h('button', { type: 'button', className: 'world-vscode-find-action', disabled: !count || readOnly, onClick: () => replaceFound(false) }, '替换'),
      h('button', { type: 'button', className: 'world-vscode-find-action', disabled: !count || readOnly, onClick: () => replaceFound(true) }, '全部替换')))
}
