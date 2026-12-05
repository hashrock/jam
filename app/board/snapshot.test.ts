/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type El, sectionSize } from './model.ts'
import { agentSnapshot } from './snapshot.ts'

const fixed = () => ({ width: 100.4, height: 50.6 })

test('w/h を実寸に置き換え、座標と寸法を丸める', () => {
  const board = {
    elements: [{ id: 'n', type: 'note', text: 'hi', x: 10.6, y: -3.2, w: 300 } as El],
    edges: [{ id: 'e', from: 'n', to: 'n' }],
  }
  const snap = agentSnapshot(board, fixed)
  assert.deepEqual(snap.elements, [{ id: 'n', type: 'note', text: 'hi', x: 11, y: -3, w: 100, h: 51 }])
  assert.equal(snap.edges, board.edges)
})

test('未配置の座標は 0 になる', () => {
  const snap = agentSnapshot({ elements: [{ id: 't', type: 'task', text: 'a' }], edges: [] }, fixed)
  assert.deepEqual(snap.elements[0], { id: 't', type: 'task', text: 'a', x: 0, y: 0, w: 100, h: 51 })
})

test('セクションの寸法も sizeOf に任せる（withSectionSize と同じく sectionSize を返せば保存された寸法か既定値）', () => {
  const sizeOf = (el: El) => (el.type === 'section' ? sectionSize(el) : assert.fail('only sections here'))
  const snap = agentSnapshot(
    {
      elements: [
        { id: 's1', type: 'section', title: 'A', x: 0, y: 0, w: 500.5, h: 320.2 },
        { id: 's2', type: 'section', title: 'B' },
      ],
      edges: [],
    },
    sizeOf,
  )
  assert.deepEqual(snap.elements, [
    { id: 's1', type: 'section', title: 'A', x: 0, y: 0, w: 501, h: 320 },
    { id: 's2', type: 'section', title: 'B', x: 0, y: 0, w: 640, h: 400 },
  ])
})

test('元の盤面を書き換えない', () => {
  const el: El = { id: 'n', type: 'note', text: 'x', x: 1.5, w: 200 }
  agentSnapshot({ elements: [el], edges: [] }, fixed)
  assert.deepEqual(el, { id: 'n', type: 'note', text: 'x', x: 1.5, w: 200 })
})
