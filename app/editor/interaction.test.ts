/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { interactionMode } from './interaction.ts'

test('編集・選択ツール: 選ぶ・動かす・つなぐ・ダブルクリックで置くが全部できる', () => {
  assert.deepEqual(interactionMode(false, 'select'), {
    canEdit: true,
    canSelect: true,
    canDrag: true,
    canConnect: true,
    canCreateOnDoubleClick: true,
    placing: null,
    panButtons: [1],
    focusable: true,
    cursor: 'select',
  })
})

test('編集・手のひら: 選べず、左ドラッグでパンする', () => {
  const m = interactionMode(false, 'hand')
  assert.equal(m.canEdit, true)
  assert.equal(m.canSelect, false)
  assert.equal(m.canDrag, false)
  assert.equal(m.canConnect, false)
  assert.equal(m.canCreateOnDoubleClick, false)
  assert.equal(m.placing, null)
  assert.deepEqual(m.panButtons, [0, 1])
  assert.equal(m.cursor, 'hand')
})

test('編集・要素のツール: 選べるが動かせず、次のクリックで置く', () => {
  const m = interactionMode(false, 'note')
  assert.equal(m.canSelect, true)
  assert.equal(m.canDrag, false)
  assert.equal(m.canConnect, false)
  assert.equal(m.canCreateOnDoubleClick, false)
  assert.equal(m.placing, 'note')
  assert.deepEqual(m.panButtons, [1])
  assert.equal(m.cursor, 'place')
})

test('閲覧専用: どのツールでも見て回るだけ', () => {
  for (const tool of ['select', 'hand', 'section'] as const) {
    const m = interactionMode(true, tool)
    assert.equal(m.canEdit, false, tool)
    assert.equal(m.canSelect, false, tool)
    assert.equal(m.canDrag, false, tool)
    assert.equal(m.canConnect, false, tool)
    assert.equal(m.canCreateOnDoubleClick, false, tool)
    assert.equal(m.placing, null, tool)
    assert.deepEqual(m.panButtons, [0, 1], tool)
    assert.equal(m.focusable, false, tool)
  }
})
