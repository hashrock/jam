// エージェント向けの盤面。リモート MCP（Durable Object）と WebMCP（ページ）の get_board が同じ形を返すよう、ここにまとめる
import type { Board, El } from './model.ts'
import type { SizeOf } from './placement'

/** 座標は親からの相対値、w/h は実寸（sizeOf が返す値。セクションも含めて sizeOf に任せる） */
export function agentSnapshot(board: Pick<Board, 'elements' | 'edges'>, sizeOf: SizeOf) {
  return {
    elements: board.elements.map((e) => {
      const { width, height } = sizeOf(e)
      const { w: _w, h: _h, ...rest } = e as El & { h?: number }
      return { ...rest, x: Math.round(e.x ?? 0), y: Math.round(e.y ?? 0), w: Math.round(width), h: Math.round(height) }
    }),
    edges: board.edges,
  }
}
