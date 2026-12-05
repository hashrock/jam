/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Board, El } from './model.ts'
import { applyOps, diff, type Op, patchOp, withIds } from './ops.ts'

const board = (elements: El[] = [], edges: Board['edges'] = []): Board => ({ elements, edges })
const apply = (b: Board, ops: Op[]) => applyOps(b, ops)
const el = (b: Board, id: string) => b.elements.find((e) => e.id === id)

// ---------------------------------------------------------------------------
// create

test('create: 本文フィールドの既定値を補う', () => {
  const { board: b, ids } = apply(board(), [
    { op: 'create', type: 'section', id: 's' },
    { op: 'create', type: 'note', id: 'n' },
    { op: 'create', type: 'task', id: 't' },
    { op: 'create', type: 'link', id: 'l' },
    { op: 'create', type: 'box', id: 'b' },
    { op: 'create', type: 'code', id: 'c' },
    { op: 'create', type: 'text', id: 'x' },
  ])
  assert.deepEqual(ids, ['s', 'n', 't', 'l', 'b', 'c', 'x'])
  assert.deepEqual(b.elements, [
    { id: 's', type: 'section', title: '' },
    { id: 'n', type: 'note', text: '' },
    { id: 't', type: 'task', text: '' },
    { id: 'l', type: 'link', url: '' },
    { id: 'b', type: 'box', text: '' },
    { id: 'c', type: 'code', code: '' },
    { id: 'x', type: 'text', text: '' },
  ])
})

test('create: 型ごとのフィールドと共通フィールドだけを拾う', () => {
  const { board: b } = apply(board(), [
    { op: 'create', type: 'box', id: 'b', text: 'hi', shape: 'db', x: 1, y: 2, w: 3, color: 'red', done: true, junk: 1 },
  ])
  assert.deepEqual(el(b, 'b'), { id: 'b', type: 'box', text: 'hi', shape: 'db', x: 1, y: 2, w: 3, color: 'red' })
})

test('create: id を省くと型名の頭文字で振る', () => {
  const { board: b, ids } = apply(board(), [{ op: 'create', type: 'note', text: 'a' }])
  assert.equal(ids.length, 1)
  assert.match(ids[0], /^n[a-z0-9]+$/)
  assert.equal(el(b, ids[0])?.type, 'note')
})

test('create: 不正な入力は拒否する', () => {
  const base = board([{ id: 'n', type: 'note', text: '' }], [{ id: 'e', from: 'n', to: 'n' }])
  const cases: [Op, RegExp][] = [
    [{ op: 'create', type: 'nope' as never, id: 'z' }, /unknown type "nope"/],
    [{ op: 'create', type: 'toString' as never, id: 'z' }, /unknown type/],
    [{ op: 'create', type: 'note', id: 'n' }, /id "n" already exists/],
    [{ op: 'create', type: 'note', id: 'e' }, /id "e" already exists/],
    [{ op: 'create', type: 'note', id: 'z', color: 'mauve' }, /unknown color "mauve"/],
    [{ op: 'create', type: 'link', id: 'z', url: 'javascript:alert(1)' }, /url must start with http/],
    [{ op: 'create', type: 'box', id: 'z', shape: 'foo' }, /unknown shape "foo"/],
    [{ op: 'create', type: 'text', id: 'z', size: 'huge' }, /unknown size "huge"/],
    [{ op: 'create', type: 'note', id: 'z', parent: 'n' }, /parent "n" is not a section/],
    [{ op: 'create', type: 'note', id: 'z', parent: 'missing' }, /parent "missing" is not a section/],
  ]
  for (const [op, re] of cases) assert.throws(() => apply(base, [op]), re, JSON.stringify(op))
})

test('create: 親セクションの中に作れる', () => {
  const { board: b } = apply(board(), [
    { op: 'create', type: 'section', id: 's' },
    { op: 'create', type: 'note', id: 'n', parent: 's' },
  ])
  assert.equal(el(b, 'n')?.parent, 's')
})

// ---------------------------------------------------------------------------
// update

test('update: フィールドを上書きし、null で消す', () => {
  const base = board([{ id: 't', type: 'task', text: 'a', done: true, color: 'red', x: 1, y: 2 }])
  const { board: b, ids } = apply(base, [{ op: 'update', id: 't', text: 'b', done: null, color: null, shape: 'db' }])
  assert.deepEqual(ids, ['t'])
  assert.deepEqual(el(b, 't'), { id: 't', type: 'task', text: 'b', x: 1, y: 2 })
})

test('update: 型は変えられない', () => {
  const { board: b } = apply(board([{ id: 'n', type: 'note', text: '' }]), [{ op: 'update', id: 'n', type: 'task' }])
  assert.equal(el(b, 'n')?.type, 'note')
})

test('update: 親を変えて座標を指定しなければ未配置に戻す', () => {
  const base = board([
    { id: 's', type: 'section', title: '' },
    { id: 'n', type: 'note', text: '', x: 10, y: 20 },
  ])
  const { board: b } = apply(base, [{ op: 'update', id: 'n', parent: 's' }])
  assert.deepEqual(el(b, 'n'), { id: 'n', type: 'note', text: '', parent: 's' })
  const { board: b2 } = apply(base, [{ op: 'update', id: 'n', parent: 's', x: 5 }])
  assert.deepEqual(el(b2, 'n'), { id: 'n', type: 'note', text: '', parent: 's', x: 5, y: 20 })
})

test('update: 親を外すと null で消える', () => {
  const base = board([
    { id: 's', type: 'section', title: '' },
    { id: 'n', type: 'note', text: '', parent: 's', x: 1, y: 1 },
  ])
  const { board: b } = apply(base, [{ op: 'update', id: 'n', parent: null, x: 3, y: 4 }])
  assert.deepEqual(el(b, 'n'), { id: 'n', type: 'note', text: '', x: 3, y: 4 })
})

test('update: 矢印も更新できる', () => {
  const base = board(
    [
      { id: 'a', type: 'note', text: '' },
      { id: 'b', type: 'note', text: '' },
    ],
    [{ id: 'e', from: 'a', to: 'b', label: 'x', dashed: true }],
  )
  const { board: b } = apply(base, [{ op: 'update', id: 'e', label: 'y', dashed: null, text: 'ignored' }])
  assert.deepEqual(b.edges, [{ id: 'e', from: 'a', to: 'b', label: 'y' }])
  assert.throws(() => apply(base, [{ op: 'update', id: 'e', to: 'zz' }]), /edge endpoints must be elements/)
})

test('update: 不正な入力は拒否する', () => {
  const base = board([
    { id: 's', type: 'section', title: '' },
    { id: 's2', type: 'section', title: '', parent: 's' },
    { id: 'n', type: 'note', text: '' },
  ])
  assert.throws(() => apply(base, [{ op: 'update', id: 'zz' }]), /no element or edge "zz"/)
  assert.throws(() => apply(base, [{ op: 'update', id: 's', parent: 's2' }]), /would create a cycle/)
  assert.throws(() => apply(base, [{ op: 'update', id: 's', parent: 's' }]), /would create a cycle/)
  assert.throws(() => apply(base, [{ op: 'update', id: 'n', color: 'mauve' }]), /unknown color/)
  const shaped = board([
    { id: 'b', type: 'box', text: '', shape: 'db' },
    { id: 't', type: 'text', text: '', size: 'lg' },
  ])
  assert.throws(() => apply(shaped, [{ op: 'update', id: 'b', shape: 'star' }]), /unknown shape "star"/)
  assert.throws(() => apply(shaped, [{ op: 'update', id: 't', size: 0 }]), /unknown size "0"/)
  // null で消すのは許す（既定の形・大きさに戻る）
  assert.deepEqual(apply(shaped, [{ op: 'update', id: 'b', shape: null }]).board.elements[0], { id: 'b', type: 'box', text: '' })
})

// ---------------------------------------------------------------------------
// delete / connect / layout

test('delete: 子孫とつながる矢印も消す。無い id は無視する', () => {
  const base = board(
    [
      { id: 's', type: 'section', title: '' },
      { id: 'a', type: 'note', text: '', parent: 's' },
      { id: 'b', type: 'note', text: '' },
      { id: 'c', type: 'note', text: '' },
    ],
    [
      { id: 'e1', from: 'a', to: 'b' },
      { id: 'e2', from: 'b', to: 'c' },
    ],
  )
  const { board: b, ids } = apply(base, [
    { op: 'delete', id: 's' },
    { op: 'delete', id: 'missing' },
  ])
  assert.deepEqual(ids, ['s', 'missing'])
  assert.deepEqual(
    b.elements.map((e) => e.id),
    ['b', 'c'],
  )
  assert.deepEqual(
    b.edges.map((e) => e.id),
    ['e2'],
  )
  const { board: b2 } = apply(base, [{ op: 'delete', id: 'e2' }])
  assert.deepEqual(
    b2.edges.map((e) => e.id),
    ['e1'],
  )
})

test('connect: 矢印を足し、同じ id なら上書きする', () => {
  const base = board([
    { id: 'a', type: 'note', text: '' },
    { id: 'b', type: 'note', text: '' },
  ])
  const { board: b } = apply(base, [{ op: 'connect', id: 'e', from: 'a', to: 'b', label: 'x' }])
  assert.deepEqual(b.edges, [{ id: 'e', from: 'a', to: 'b', label: 'x' }])
  const { board: b2 } = apply(b, [{ op: 'connect', id: 'e', from: 'b', to: 'a', dashed: true }])
  assert.deepEqual(b2.edges, [{ id: 'e', from: 'b', to: 'a', label: 'x', dashed: true }])
  const { ids } = apply(base, [{ op: 'connect', from: 'a', to: 'b' }])
  assert.match(ids[0], /^e[a-z0-9]+$/)
})

test('connect: 不正な入力は拒否する', () => {
  const base = board([{ id: 'a', type: 'note', text: '' }])
  assert.throws(() => apply(base, [{ op: 'connect', from: 'a', to: 'zz' }]), /no element "zz"/)
  assert.throws(() => apply(base, [{ op: 'connect', from: 'zz', to: 'a' }]), /no element "zz"/)
  assert.throws(() => apply(base, [{ op: 'connect', id: 'a', from: 'a', to: 'a' }]), /id "a" is an element/)
})

test('layout: 要求を積む', () => {
  const base = board([{ id: 's', type: 'section', title: '' }])
  const { board: b, ids } = apply(base, [
    { op: 'layout', mode: 'grid' },
    { op: 'layout', id: 's', mode: 'dag' },
  ])
  assert.deepEqual(ids, ['', 's'])
  assert.deepEqual(b.layouts, [{ mode: 'grid' }, { id: 's', mode: 'dag' }])
  assert.equal(apply(base, []).board.layouts, undefined)
  assert.throws(() => apply(base, [{ op: 'layout', mode: 'x' as never }]), /mode must be/)
  assert.throws(() => apply(base, [{ op: 'layout', id: 'zz', mode: 'grid' }]), /"zz" is not a section/)
})

// ---------------------------------------------------------------------------
// patch

test('patch: 要素と矢印を丸ごと置き換え・追加・削除する', () => {
  const base = board(
    [
      { id: 'a', type: 'note', text: 'a' },
      { id: 'b', type: 'note', text: 'b' },
    ],
    [{ id: 'e', from: 'a', to: 'b' }],
  )
  const { board: b, ids } = apply(base, [
    patchOp({
      elements: { a: { id: 'a', type: 'task', text: 'A' }, b: null, c: { id: 'c', type: 'note', text: 'c' } },
      edges: { e: null, f: { id: 'f', from: 'a', to: 'c' } },
    }),
  ])
  assert.deepEqual(ids, [])
  assert.deepEqual(b.elements, [
    { id: 'a', type: 'task', text: 'A' },
    { id: 'c', type: 'note', text: 'c' },
  ])
  assert.deepEqual(b.edges, [{ id: 'f', from: 'a', to: 'c' }])
  assert.throws(
    () => apply(base, [patchOp({ elements: { a: { id: 'x', type: 'note', text: '' } }, edges: {} })]),
    /patch key "a" does not match/,
  )
})

test('patch: coords は座標と大きさだけ上書きし、h はセクションだけ', () => {
  const base = board(
    [
      { id: 's', type: 'section', title: '' },
      { id: 'n', type: 'note', text: '' },
    ],
    [],
  )
  const { board: b } = apply({ ...base, layouts: [{ mode: 'grid' }] }, [
    {
      op: 'patch',
      coords: { s: { x: 1, y: 2, w: 3, h: 4 }, n: { x: 5, h: 6 }, gone: { x: 9 } },
      clearLayouts: true,
    },
  ])
  assert.deepEqual(b.elements, [
    { id: 's', type: 'section', title: '', x: 1, y: 2, w: 3, h: 4 },
    { id: 'n', type: 'note', text: '', x: 5 },
  ])
  assert.equal(b.layouts, undefined)
  assert.deepEqual(patchOp({ elements: {}, edges: {} }), { op: 'patch', elements: {}, edges: {} })
  assert.deepEqual(patchOp({ elements: {}, edges: {} }, true), { op: 'patch', elements: {}, edges: {}, clearLayouts: true })
})

// ---------------------------------------------------------------------------
// 全体

test('どれか1つでも不正なら何も変えず、失敗した op の番号を付けて投げる', () => {
  const base = board([{ id: 'a', type: 'note', text: '' }])
  const snapshot = structuredClone(base)
  assert.throws(
    () =>
      apply(base, [
        { op: 'create', type: 'note', id: 'b' },
        { op: 'update', id: 'zz' },
      ]),
    /^Error: ops\[1\]: no element or edge "zz"$/,
  )
  assert.deepEqual(base, snapshot)
  assert.throws(() => apply(base, [{ op: 'nope' } as never]), /ops\[0\]: unknown op "nope"/)
})

test('同じバッチの後の op は前の op の結果を参照できる', () => {
  const { board: b } = apply(board(), [
    { op: 'create', type: 'section', id: 's' },
    { op: 'create', type: 'note', id: 'a', parent: 's' },
    { op: 'create', type: 'note', id: 'b' },
    { op: 'connect', id: 'e', from: 'a', to: 'b' },
    { op: 'update', id: 'a', text: 'hi' },
  ])
  assert.equal(b.elements.length, 3)
  assert.deepEqual(el(b, 'a'), { id: 'a', type: 'note', text: 'hi', parent: 's' })
})

test('親が子より前に並ぶよう並べ直す', () => {
  const base = board([
    { id: 'n', type: 'note', text: '' },
    { id: 's', type: 'section', title: '' },
  ])
  const { board: b } = apply(base, [{ op: 'update', id: 'n', parent: 's' }])
  assert.deepEqual(
    b.elements.map((e) => e.id),
    ['s', 'n'],
  )
})

test('壊れた参照を直す: セクションでない親を外し、端点の無い矢印を消す', () => {
  const base = board(
    [
      { id: 'a', type: 'note', text: '' },
      { id: 'b', type: 'note', text: '', parent: 'a' },
    ],
    [{ id: 'e', from: 'a', to: 'gone' }],
  )
  const { board: b } = apply(base, [])
  assert.deepEqual(b.elements, [
    { id: 'a', type: 'note', text: '' },
    { id: 'b', type: 'note', text: '' },
  ])
  assert.deepEqual(b.edges, [])
})

test('withIds: id の無い create / connect にだけ重ならない id を振る', () => {
  const base = board([{ id: 'a', type: 'note', text: '' }])
  const ops = withIds(base, [
    { op: 'create', type: 'note' },
    { op: 'create', type: 'note' },
    { op: 'create', type: 'note', id: 'keep' },
    { op: 'connect', from: 'a', to: 'a' },
    { op: 'delete', id: 'a' },
  ])
  const ids = ops.map((o) => ('id' in o ? o.id : undefined))
  assert.equal(new Set(ids).size, 5)
  assert.equal(ids[2], 'keep')
  assert.equal(ids[4], 'a')
  assert.ok(!ids.slice(0, 2).includes('a'))
})

test('diff: 変わった要素・矢印の前後を返し、変化が無ければ null', () => {
  const a = board([{ id: 'a', type: 'note', text: '' }])
  assert.equal(diff(a, a), null)
  assert.equal(diff(a, structuredClone(a)), null)
  const b = apply(a, [
    { op: 'update', id: 'a', text: 'x' },
    { op: 'create', type: 'note', id: 'b' },
    { op: 'connect', id: 'e', from: 'a', to: 'b' },
  ]).board
  const d = diff(a, b)!
  assert.deepEqual(d.before, {
    elements: { a: { id: 'a', type: 'note', text: '' }, b: null },
    edges: { e: null },
  })
  assert.deepEqual(d.after, {
    elements: { a: { id: 'a', type: 'note', text: 'x' }, b: { id: 'b', type: 'note', text: '' } },
    edges: { e: { id: 'e', from: 'a', to: 'b' } },
  })
  // before を当てると元に戻る
  assert.deepEqual(apply(b, [patchOp(d.before)]).board, a)
})
