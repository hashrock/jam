// 盤面上の絶対座標と当たり判定。要素の座標は親セクションからの相対なので、親をたどって絶対座標にする。
import type { Pos } from './layout.ts'
import type { El } from './model.ts'
import type { SizeOf } from './placement.ts'

export type Rect = { x: number; y: number; width: number; height: number }

/** 要素の絶対座標（未配置の座標は 0 とみなす） */
export function absPos(id: string, els: Map<string, El>): Pos {
  const el = els.get(id)
  if (!el) return { x: 0, y: 0 }
  const p = el.parent ? absPos(el.parent, els) : { x: 0, y: 0 }
  return { x: p.x + (el.x ?? 0), y: p.y + (el.y ?? 0) }
}

/** 要素の絶対座標での矩形 */
export function absRect(id: string, els: Map<string, El>, sizeOf: SizeOf): Rect {
  const el = els.get(id)
  const p = absPos(id, els)
  const s = el ? sizeOf(el) : { width: 0, height: 0 }
  return { x: p.x, y: p.y, width: s.width, height: s.height }
}

/** outer が点または矩形を含むか（境界上も含む） */
export function contains(outer: Rect, inner: Rect | Pos): boolean {
  const w = 'width' in inner ? inner.width : 0
  const h = 'height' in inner ? inner.height : 0
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + w <= outer.x + outer.width && inner.y + h <= outer.y + outer.height
}

/**
 * その点を含む一番内側のセクション。els は親が子より前に並んでいる前提で、後ろほど深いとみなす。
 * exclude に入っているセクションは対象にしない。
 */
export function innermostSectionAt(p: Pos, els: El[], sizeOf: SizeOf, exclude?: ReadonlySet<string>): El | undefined {
  const map = new Map(els.map((e) => [e.id, e]))
  let hit: El | undefined
  for (const e of els) {
    if (e.type !== 'section' || exclude?.has(e.id)) continue
    if (contains(absRect(e.id, map, sizeOf), p)) hit = e
  }
  return hit
}
