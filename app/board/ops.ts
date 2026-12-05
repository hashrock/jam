// 盤面への操作の適用。ブラウザ（楽観的更新）とサーバー（正本）の両方で同じ関数を使う。
import {
  type Board,
  type Color,
  COLOR_NAMES,
  type Edge,
  type El,
  type ElType,
  EL_TYPES,
  ELEMENT_SPECS,
  type LayoutMode,
  type LayoutRequest,
  type Patch,
  SHAPES,
  TEXT_SIZES,
} from './model.ts'
import { isWebUrl } from './url.ts'

export type Op =
  | ({ op: 'create'; type: ElType; id?: string } & Record<string, unknown>)
  | ({ op: 'update'; id: string } & Record<string, unknown>)
  | { op: 'delete'; id: string }
  | { op: 'connect'; id?: string; from: string; to: string; label?: string; dashed?: boolean }
  | { op: 'layout'; id?: string; mode: LayoutMode }
  /**
   * 要素・矢印を丸ごと置き換える（null で削除）。undo/redo に使う。
   * coords は自動配置の結果で、座標と大きさだけを上書きする（消えた要素は無視）
   */
  | {
      op: 'patch'
      elements?: Patch['elements']
      edges?: Patch['edges']
      coords?: Record<string, Coords>
      clearLayouts?: boolean
    }

export type Coords = { x?: number; y?: number; w?: number; h?: number }

/** 種類ごとに受け付けるフィールド */
const CREATE_FIELDS = Object.fromEntries(EL_TYPES.map((t) => [t, ELEMENT_SPECS[t].fields])) as Record<ElType, readonly string[]>
const COMMON_FIELDS = ['parent', 'x', 'y', 'w', 'color']
const EDGE_FIELDS = ['from', 'to', 'label', 'dashed']

function pick(src: Record<string, unknown>, keys: readonly string[]) {
  const out: Record<string, unknown> = {}
  for (const k of keys) if (k in src) out[k] = src[k]
  return out
}

export function descendants(id: string, els: El[]): Set<string> {
  const out = new Set([id])
  let grew = true
  while (grew) {
    grew = false
    for (const e of els) {
      if (e.parent && out.has(e.parent) && !out.has(e.id)) {
        out.add(e.id)
        grew = true
      }
    }
  }
  return out
}

/** 親が子より前に来るよう並べ直す（元の順序はなるべく保つ） */
export function normalize(els: El[]): El[] {
  const map = new Map(els.map((e) => [e.id, e]))
  const depth = (e: El, seen = 0): number =>
    e.parent && map.has(e.parent) && seen < 32 ? 1 + depth(map.get(e.parent)!, seen + 1) : 0
  return els
    .map((e, i) => ({ e, i, d: depth(e) }))
    .sort((a, b) => a.d - b.d || a.i - b.i)
    .map((x) => x.e)
}

/** 同時編集で壊れた参照を直す（消えた親を外す、端点の消えた矢印を消す） */
function sanitize(board: Board): Board {
  const map = new Map(board.elements.map((e) => [e.id, e]))
  const elements = board.elements.map((e) => {
    if (!e.parent || map.get(e.parent)?.type === 'section') return e
    const { parent: _, ...rest } = e
    return rest as El
  })
  const edges = board.edges.filter((e) => map.has(e.from) && map.has(e.to))
  return { ...board, elements: normalize(elements), edges }
}

export function newId(prefix: string, taken: Set<string>): string {
  for (;;) {
    const id = `${prefix[0]}${Math.random().toString(36).slice(2, 7)}`
    if (!taken.has(id)) return id
  }
}

/** id を省いた create / connect に id を振る。送る前に確定させておけば、どこで適用しても同じ結果になる */
export function withIds(board: Board, ops: Op[]): Op[] {
  const taken = new Set([...board.elements.map((e) => e.id), ...board.edges.map((e) => e.id)])
  return ops.map((op) => {
    if ((op.op === 'create' || op.op === 'connect') && !op.id) {
      const id = newId(op.op === 'create' ? op.type : 'edge', taken)
      taken.add(id)
      return { ...op, id }
    }
    return op
  })
}

/** obj の写しから、値が null のフィールドを消す（keys を渡したらその中だけ） */
function stripNulls<T extends object>(obj: T, keys: Iterable<string> = Object.keys(obj)): T {
  const out = { ...obj } as Record<string, unknown>
  for (const k of keys) if (out[k] === null) delete out[k]
  return out as T
}

/** 適用中の盤面。Map は挿入順を保ち、既存のキーへの set は位置を変えないので、配列と同じ並びになる */
type Draft = { els: Map<string, El>; edges: Map<string, Edge>; layouts: LayoutRequest[] }

/** els には検査する要素自身がもう入っている前提 */
function validate(el: El, els: Map<string, El>) {
  if (el.color && !COLOR_NAMES.includes(el.color as Color))
    throw new Error(`unknown color "${el.color}". use one of: ${COLOR_NAMES.join(', ')}`)
  if (el.type === 'box' && el.shape != null && !SHAPES.includes(el.shape))
    throw new Error(`unknown shape "${el.shape}". use one of: ${SHAPES.join(', ')}`)
  if (el.type === 'text' && el.size != null && !TEXT_SIZES.includes(el.size))
    throw new Error(`unknown size "${el.size}". use one of: ${TEXT_SIZES.join(', ')}`)
  if (el.type === 'link' && el.url && !isWebUrl(el.url))
    throw new Error(`url must start with http:// or https:// (got "${el.url}")`)
  if (el.parent != null) {
    const p = els.get(el.parent)
    if (!p || p.type !== 'section') throw new Error(`parent "${el.parent}" is not a section`)
    if (descendants(el.id, [...els.values()]).has(el.parent)) throw new Error(`parent "${el.parent}" would create a cycle`)
  }
}

type OpOf<K extends Op['op']> = Extract<Op, { op: K }>
/** 1つの操作を d に適用する。戻り値は結果の ids に積む id（undefined なら積まない） */
type Apply<K extends Op['op']> = (op: OpOf<K>, d: Draft) => string | undefined

const applyCreate: Apply<'create'> = (op, d) => {
  if (!Object.hasOwn(CREATE_FIELDS, op.type)) throw new Error(`unknown type "${op.type}"`)
  const id = op.id!
  if (d.els.has(id) || d.edges.has(id)) throw new Error(`id "${id}" already exists`)
  const el = { ...pick(op, [...COMMON_FIELDS, ...CREATE_FIELDS[op.type]]), id, type: op.type } as El
  ;(el as Record<string, unknown>)[ELEMENT_SPECS[el.type].contentField] ??= ''
  d.els.set(id, el)
  validate(el, d.els)
  return id
}

const applyUpdate: Apply<'update'> = (op, d) => {
  const edge = d.edges.get(op.id)
  if (edge) {
    const next = stripNulls({ ...edge, ...pick(op, EDGE_FIELDS) } as Edge)
    if (!d.els.has(next.from) || !d.els.has(next.to)) throw new Error('edge endpoints must be elements')
    d.edges.set(op.id, next)
    return op.id
  }
  const cur = d.els.get(op.id)
  if (!cur) throw new Error(`no element or edge "${op.id}"`)
  const patch = pick(op, [...COMMON_FIELDS, ...CREATE_FIELDS[cur.type]])
  const next = stripNulls({ ...cur, ...patch } as El, Object.keys(patch))
  // 親を変えて座標を指定しなかったら、新しい親の中で自動配置する
  if ('parent' in patch && patch.parent !== cur.parent && !('x' in patch || 'y' in patch)) {
    delete next.x
    delete next.y
  }
  d.els.set(op.id, next)
  validate(next, d.els)
  return op.id
}

const applyDelete: Apply<'delete'> = (op, d) => {
  // 存在しない id は無視する（親と子、ノードと接続エッジを同時に消すケース）
  const gone = d.els.has(op.id) ? descendants(op.id, [...d.els.values()]) : new Set([op.id])
  for (const id of gone) d.els.delete(id)
  for (const e of d.edges.values()) if (gone.has(e.id) || gone.has(e.from) || gone.has(e.to)) d.edges.delete(e.id)
  return op.id
}

const applyConnect: Apply<'connect'> = (op, d) => {
  if (!d.els.has(op.from)) throw new Error(`no element "${op.from}"`)
  if (!d.els.has(op.to)) throw new Error(`no element "${op.to}"`)
  if (d.els.has(op.id!)) throw new Error(`id "${op.id}" is an element`)
  const edge = { ...d.edges.get(op.id!), ...pick(op, EDGE_FIELDS), id: op.id } as Edge
  d.edges.set(edge.id, edge)
  return edge.id
}

const applyLayout: Apply<'layout'> = (op, d) => {
  if (op.id && d.els.get(op.id)?.type !== 'section') throw new Error(`"${op.id}" is not a section`)
  if (op.mode !== 'grid' && op.mode !== 'dag') throw new Error('mode must be "grid" or "dag"')
  d.layouts.push(op.id ? { id: op.id, mode: op.mode } : { mode: op.mode })
  return op.id ?? ''
}

const applyPatch: Apply<'patch'> = (op, d) => {
  for (const [id, el] of Object.entries(op.elements ?? {})) {
    if (el && el.id !== id) throw new Error(`patch key "${id}" does not match element id`)
    if (el) d.els.set(id, el)
    else d.els.delete(id)
  }
  for (const [id, edge] of Object.entries(op.edges ?? {})) {
    if (edge) d.edges.set(id, edge)
    else d.edges.delete(id)
  }
  for (const [id, c] of Object.entries(op.coords ?? {})) {
    const e = d.els.get(id)
    if (!e) continue
    const next = { ...e } as El & { h?: number }
    for (const k of ['x', 'y', 'w', 'h'] as const) {
      if (typeof c[k] !== 'number') continue
      if (k === 'h' && e.type !== 'section') continue
      next[k] = c[k]
    }
    d.els.set(id, next)
  }
  if (op.clearLayouts) d.layouts = []
  return undefined
}

const APPLY: { [K in Op['op']]: Apply<K> } = {
  create: applyCreate,
  update: applyUpdate,
  delete: applyDelete,
  connect: applyConnect,
  layout: applyLayout,
  patch: applyPatch,
}

/**
 * 操作をまとめて適用する。どれか1つでも不正なら例外を投げ、盤面は変えない。
 * 座標を省いた要素は未配置のまま残る（自動配置は placement.ts）。
 */
export function applyOps(board: Board, input: Op[]): { board: Board; ids: string[] } {
  const ops = withIds(board, input)
  const d: Draft = {
    els: new Map(board.elements.map((e) => [e.id, e])),
    edges: new Map(board.edges.map((e) => [e.id, e])),
    layouts: [...(board.layouts ?? [])],
  }
  const ids: string[] = []

  ops.forEach((op, i) => {
    try {
      if (!Object.hasOwn(APPLY, op.op)) throw new Error(`unknown op "${op.op}"`)
      const id = (APPLY[op.op] as Apply<Op['op']>)(op, d)
      if (id !== undefined) ids.push(id)
    } catch (e) {
      throw new Error(`ops[${i}]: ${(e as Error).message}`, { cause: e })
    }
  })

  const next: Board = { elements: [...d.els.values()], edges: [...d.edges.values()] }
  if (d.layouts.length) next.layouts = d.layouts
  return { board: sanitize(next), ids }
}

// ---------------------------------------------------------------------------
// 差分

/** before → after で変わった要素・矢印。before 側を適用すれば元に戻る */
export function diff(before: Board, after: Board): { before: Patch; after: Patch } | null {
  const out = { before: { elements: {}, edges: {} } as Patch, after: { elements: {}, edges: {} } as Patch }
  let changed = false
  const walk = <T extends { id: string }>(a: T[], b: T[], key: 'elements' | 'edges') => {
    const am = new Map(a.map((x) => [x.id, x]))
    const bm = new Map(b.map((x) => [x.id, x]))
    for (const id of new Set([...am.keys(), ...bm.keys()])) {
      const x = am.get(id)
      const y = bm.get(id)
      if (x === y || JSON.stringify(x) === JSON.stringify(y)) continue
      ;(out.before[key] as Record<string, T | null>)[id] = x ?? null
      ;(out.after[key] as Record<string, T | null>)[id] = y ?? null
      changed = true
    }
  }
  walk(before.elements, after.elements, 'elements')
  walk(before.edges, after.edges, 'edges')
  return changed ? out : null
}

export const patchOp = (p: Patch, clearLayouts?: boolean): Op => ({ op: 'patch', ...p, ...(clearLayouts && { clearLayouts }) })
