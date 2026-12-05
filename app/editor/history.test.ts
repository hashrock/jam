/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { El, Patch } from '../board/model.ts'
import { History } from './history.ts'

const p = (text: string): Patch => ({ elements: { n: { id: 'n', type: 'note', text } }, edges: {} })
const entry = (from: string, to: string, batch?: number) => ({ batch, before: p(from), after: p(to) })
const textOf = (x: Patch) => (x.elements.n as { text: string }).text

test('undo / redo は before / after を渡し、成功したら反対側の列へ移す', () => {
  const h = new History()
  h.push(entry('a', 'b'))
  h.push(entry('b', 'c'))
  const seen: string[] = []
  const apply = (x: Patch) => (seen.push(textOf(x)), true)
  h.undo(apply)
  h.undo(apply)
  h.undo(apply) // 空なら何もしない
  h.redo(apply)
  assert.deepEqual(seen, ['b', 'a', 'b'])
})

test('適用に失敗した項目は捨てる', () => {
  const h = new History()
  h.push(entry('a', 'b'))
  h.undo(() => false)
  let called = false
  h.redo(() => (called = true))
  h.undo(() => (called = true))
  assert.equal(called, false)
})

test('新しい変更を積むとやり直しの列は消え、limit を超えた古い分は落ちる', () => {
  const h = new History()
  h.push(entry('a', 'b'))
  h.undo(() => true)
  h.push(entry('a', 'x'), 1)
  let redone = false
  h.redo(() => (redone = true))
  assert.equal(redone, false)
  h.push(entry('x', 'y'), 1)
  const seen: string[] = []
  h.undo((x) => (seen.push(textOf(x)), true))
  h.undo((x) => (seen.push(textOf(x)), true))
  assert.deepEqual(seen, ['x'])
})

test('dropBatch は拒否されたバッチの項目だけを消す', () => {
  const h = new History()
  h.push(entry('a', 'b', 1))
  h.push(entry('b', 'c', 2))
  h.dropBatch(2)
  const seen: string[] = []
  h.undo((x) => (seen.push(textOf(x)), true))
  h.undo((x) => (seen.push(textOf(x)), true))
  assert.deepEqual(seen, ['a'])
})

test('refresh は未配置で記録された「変更後」を、配置済みの値に差し替える', () => {
  const h = new History()
  const unplaced: El = { id: 'n', type: 'note', text: 'a' }
  const placed: El = { id: 'n', type: 'note', text: 'a', x: 1, y: 2 }
  h.push({ before: { elements: { n: null }, edges: {} }, after: { elements: { n: unplaced }, edges: {} } })
  h.refresh({ elements: { n: placed }, edges: {} })
  h.undo(() => true)
  let redoTo: Patch | undefined
  h.redo((x) => ((redoTo = x), true))
  assert.deepEqual(redoTo!.elements.n, placed)
})
