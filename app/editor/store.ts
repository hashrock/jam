// エディタの状態と操作の入口。中身は役割ごとに分かれている:
//   state.ts     状態の入れ物（useBoardState）
//   sync.ts      サーバーとの同期、commit、undo / redo（履歴は history.ts）
//   autoPlace.ts 実寸の計測と自動配置
// ここには UI からの操作（選択・編集・ツール・ドラッグの確定・要素を置く）を置き、ほかは再エクスポートする
import { absPos, innermostSectionAt } from '../board/geometry'
import type { Pos } from '../board/layout'
import { type Board, DEFAULT_SECTION_HEIGHT, DEFAULT_WIDTH, type El, type ElType } from '../board/model'
import { descendants, type Op } from '../board/ops'
import { growSections } from '../board/placement'
import { sizeOf } from './autoPlace'
import { emit, getState, type Overlay, type Tool } from './state'
import { tryCommit } from './sync'

export { setMeasured, settled, sizeOf } from './autoPlace'
export { getState, type Tool, useBoardState, useCanEdit } from './state'
export { commit, connect, redo, tryCommit, undo } from './sync'

// ---------------------------------------------------------------------------
// UI 専用の状態

export function setSelected(ids: Iterable<string>) {
  emit({ selected: new Set(ids) })
}

export function setEditing(id: string | null) {
  emit({ editing: id })
}

export function setTool(tool: Tool) {
  emit({ tool })
}

export function setOverlay(updates: Map<string, Overlay>) {
  const next = new Map(getState().overlay)
  for (const [id, o] of updates) next.set(id, { ...next.get(id), ...o })
  emit({ overlay: next })
}

/** 仮の位置・大きさを確定させる */
export function commitOverlay() {
  const ops: Op[] = [...getState().overlay].map(([id, o]) => ({ op: 'update' as const, id, ...o }))
  emit({ overlay: new Map() })
  if (ops.length) tryCommit(ops)
}

export const byId = (b: Board) => new Map(b.elements.map((e) => [e.id, e]))

/** ツールで新しく置く要素の初期値 */
const NEW_ELEMENT_FIELDS: Record<ElType, Record<string, unknown>> = {
  note: { text: '' },
  box: { text: '' },
  text: { text: 'テキスト', size: 'lg' },
  section: { title: 'セクション', w: DEFAULT_WIDTH.section, h: DEFAULT_SECTION_HEIGHT },
  task: { text: '' },
  link: { url: '', title: '' },
  code: { code: '', lang: 'ts' },
}

/** 指定した点を中心に要素を置き、選択して編集を始める。セクションの上なら中に入れる */
export function placeElement(type: ElType, p: Pos) {
  const fields = NEW_ELEMENT_FIELDS[type]
  if (!fields) return
  const w = DEFAULT_WIDTH[type] || 120
  const parent = type === 'section' ? undefined : innermostSectionAt(p, getState().board.elements, sizeOf)
  const origin = parent ? absPos(parent.id, byId(getState().board)) : { x: 0, y: 0 }
  const ids = tryCommit([
    {
      op: 'create',
      type,
      ...fields,
      parent: parent?.id,
      x: Math.round(p.x - origin.x - w / 2),
      y: Math.round(p.y - origin.y - 20),
    },
  ])
  if (!ids.length) return
  setSelected(ids)
  setEditing(ids[0])
}

/** ドラッグの確定。落とした位置に応じて所属セクションも変える */
export function dropElements(ids: string[]) {
  // 仮の位置を反映した盤面で判定する
  const els = getState().board.elements.map((e) => ({ ...e, ...getState().overlay.get(e.id) }) as El)
  emit({ overlay: new Map() })
  const map = new Map(els.map((e) => [e.id, e]))
  const moved = new Map<string, El>()
  for (const id of ids) {
    const el = map.get(id)
    if (!el) continue
    const abs = absPos(id, map)
    const size = sizeOf(el)
    const center = { x: abs.x + size.width / 2, y: abs.y + size.height / 2 }
    let target: El | undefined
    // 一緒に動かした親の子は、親についていく
    if (!(el.parent && ids.includes(el.parent))) {
      const exclude = new Set([...descendants(id, els), ...ids])
      target = innermostSectionAt(center, els, sizeOf, exclude)
    } else {
      target = map.get(el.parent)
    }
    const origin = target ? absPos(target.id, map) : { x: 0, y: 0 }
    const next = { ...el, x: Math.round(abs.x - origin.x), y: Math.round(abs.y - origin.y) } as El
    if (target) next.parent = target.id
    else delete next.parent
    moved.set(id, next)
  }
  // 動かした結果、親セクションからはみ出した分は広げる
  const after = growSections(
    els.map((e) => moved.get(e.id) ?? e),
    sizeOf,
  )
  const ops: Op[] = []
  const prev = byId(getState().board)
  for (const e of after) {
    const p = prev.get(e.id)
    if (!p) continue
    const changed = moved.has(e.id) || JSON.stringify(p) !== JSON.stringify(e)
    if (!changed) continue
    const { id, type: _t, ...fields } = e as El & Record<string, unknown>
    ops.push({ op: 'update', id, ...fields, parent: e.parent ?? null })
  }
  if (ops.length) tryCommit(ops)
}
