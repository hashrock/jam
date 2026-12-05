// 寸法と自動配置。primary のタブだけが行い、結果は座標だけの上書きとして送る
import { estimateSize, type Size } from '../board/layout'
import { DEFAULT_WIDTH, type El, isPlaced, needsPlacement } from '../board/model'
import type { Op } from '../board/ops'
import { placeBoard, placementOp, withSectionSize } from '../board/placement'
import type { ClientMessage } from '../board/protocol'
import { emit, getState } from './state'

/**
 * 配置の結果を確定させる口と、実寸をサーバーへ送る口。sync.ts が bindAutoPlace で渡す
 * （こちらから sync.ts を import すると循環するため）
 */
type Port = { commit: (ops: Op[]) => void; send: (msg: ClientMessage) => void }
let port: Port = { commit: () => {}, send: () => {} }
export function bindAutoPlace(p: Port) {
  port = p
}

/** 要素の実寸。セクションは自身の w/h、それ以外は計測値（なければ概算） */
export const sizeOf: (el: El) => Size = withSectionSize(
  (el) => getState().measured.get(el.id) ?? estimateSize(el, el.w ?? DEFAULT_WIDTH[el.type]),
)

let placeTimer: number | undefined
let placeDeadline = 0
let placing = false

/** 未配置の要素があれば、少し待って（実寸が測れるのを待って）配置する */
export function schedulePlacement() {
  const state = getState()
  if (!state.primary || !state.connected || !needsPlacement(state.board)) {
    placeDeadline = 0
    return
  }
  if (!placeDeadline) placeDeadline = Date.now() + 500
  clearTimeout(placeTimer)
  placeTimer = window.setTimeout(place, 16)
}

async function place() {
  if (placing) return schedulePlacement()
  const state = getState()
  const board = state.board
  if (!state.primary || !needsPlacement(board)) return
  const unmeasured = board.elements.some((e) => !isPlaced(e) && e.type !== 'section' && !state.measured.has(e.id))
  // 測れない（バックグラウンドタブなど）ときは概算サイズで進める
  if (unmeasured && Date.now() < placeDeadline) return schedulePlacement()
  placeDeadline = 0
  placing = true
  try {
    const placed = await placeBoard(board, sizeOf)
    port.commit([placementOp(board, placed)])
  } finally {
    placing = false
  }
}

let sizesTimer: number | undefined
let unsentSizes: Record<string, [number, number]> = {}

export function setMeasured(updates: [string, Size][]) {
  const m = new Map(getState().measured)
  for (const [id, s] of updates) {
    m.set(id, s)
    unsentSizes[id] = [Math.round(s.width), Math.round(s.height)]
  }
  emit({ measured: m })
  schedulePlacement()
  // サーバー側の概算配置に実寸を使ってもらう
  clearTimeout(sizesTimer)
  sizesTimer = window.setTimeout(() => {
    if (!getState().primary) return
    port.send({ type: 'sizes', sizes: unsentSizes })
    unsentSizes = {}
  }, 1000)
}

/** エージェント向け: 自動配置まで終わるのを待つ */
export async function settled(timeout = 4000) {
  const end = Date.now() + timeout
  while (needsPlacement(getState().board) && Date.now() < end) await new Promise((r) => setTimeout(r, 50))
}
