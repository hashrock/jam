/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { absPos, absRect, contains, innermostSectionAt } from './geometry.ts'
import type { El } from './model.ts'

const size = (el: El) => (el.type === 'section' ? { width: el.w ?? 0, height: el.h ?? 0 } : { width: 10, height: 10 })
const section = (id: string, x: number, y: number, w: number, h: number, parent?: string): El => ({ id, type: 'section', title: id, x, y, w, h, parent })

// outer(0,0 200x200) の中に inner(50,50 100x100)。後ろほど深い
const els: El[] = [section('outer', 0, 0, 200, 200), section('inner', 50, 50, 100, 100, 'outer'), { id: 'n', type: 'note', text: '', x: 5, y: 7, parent: 'inner' }]
const map = new Map(els.map((e) => [e.id, e]))

test('absPos は親をたどって足し合わせる', () => {
  assert.deepEqual(absPos('n', map), { x: 55, y: 57 })
  assert.deepEqual(absPos('missing', map), { x: 0, y: 0 })
})

test('absRect は絶対座標と寸法の矩形', () => {
  assert.deepEqual(absRect('inner', map, size), { x: 50, y: 50, width: 100, height: 100 })
  assert.deepEqual(absRect('n', map, size), { x: 55, y: 57, width: 10, height: 10 })
})

test('contains は境界を含む', () => {
  const r = { x: 0, y: 0, width: 10, height: 10 }
  assert.equal(contains(r, { x: 0, y: 10 }), true)
  assert.equal(contains(r, { x: 10.1, y: 5 }), false)
  assert.equal(contains(r, { x: 0, y: 0, width: 10, height: 10 }), true)
  assert.equal(contains(r, { x: 1, y: 1, width: 10, height: 5 }), false)
})

test('innermostSectionAt は一番内側のセクションを返す', () => {
  assert.equal(innermostSectionAt({ x: 100, y: 100 }, els, size)?.id, 'inner')
  assert.equal(innermostSectionAt({ x: 10, y: 10 }, els, size)?.id, 'outer')
  assert.equal(innermostSectionAt({ x: 300, y: 10 }, els, size), undefined)
})

test('innermostSectionAt は exclude のセクションを飛ばす', () => {
  assert.equal(innermostSectionAt({ x: 100, y: 100 }, els, size, new Set(['inner']))?.id, 'outer')
  assert.equal(innermostSectionAt({ x: 100, y: 100 }, els, size, new Set(['inner', 'outer'])), undefined)
})
