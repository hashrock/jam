// エージェント向けの盤面。リモート MCP（Durable Object）と WebMCP（ページ）の get_board が同じ形を返すよう、ここにまとめる
import { type Board, DEFAULT_WIDTH, type El } from './model.ts'
import type { SizeOf } from './placement'

/** 座標は親からの相対値、w/h は実寸（sizeOf が返す値。セクションは保存された寸法） */
export function agentSnapshot(board: Pick<Board, 'elements' | 'edges'>, sizeOf: SizeOf) {
  return {
    elements: board.elements.map((e) => {
      const { width, height } = e.type === 'section' ? { width: e.w ?? DEFAULT_WIDTH.section, height: e.h ?? 400 } : sizeOf(e)
      const { w: _w, h: _h, ...rest } = e as El & { h?: number }
      return { ...rest, x: Math.round(e.x ?? 0), y: Math.round(e.y ?? 0), w: Math.round(width), h: Math.round(height) }
    }),
    edges: board.edges,
  }
}
