// 閲覧専用かどうかと選んでいるツールから、キャンバスで何ができるかを決める。
// Canvas の React Flow の props とハンドラは、readOnly と tool を直接見ずにこれだけを見る
import type { ElType } from '../board/model'
import type { Tool } from './state'

export type InteractionMode = {
  /** 盤面を変えられる（置く・貼る・切り取る・消す・編集する・ショートカット） */
  canEdit: boolean
  /** クリックや範囲で要素を選べる */
  canSelect: boolean
  /** 要素をドラッグで動かせる、左ドラッグで範囲選択できる */
  canDrag: boolean
  /** ハンドルから矢印を引ける */
  canConnect: boolean
  /** 何も無い所のダブルクリックで付箋を置ける */
  canCreateOnDoubleClick: boolean
  /** 次のクリックで置く要素の種類（無ければ null） */
  placing: ElType | null
  /** ドラッグでパンするマウスボタン（0 = 左, 1 = 中） */
  panButtons: number[]
  /** 要素にフォーカス枠を出す（閲覧だけのときは触れる物に見せない） */
  focusable: boolean
  /** カーソルの種類（CSS の tool-* クラス） */
  cursor: 'select' | 'hand' | 'place'
}

export function interactionMode(readOnly: boolean, tool: Tool): InteractionMode {
  const idle = !readOnly && tool === 'select'
  const placing = !readOnly && tool !== 'select' && tool !== 'hand' ? tool : null
  return {
    canEdit: !readOnly,
    canSelect: !readOnly && tool !== 'hand',
    canDrag: idle,
    canConnect: idle,
    canCreateOnDoubleClick: idle,
    placing,
    // 閲覧だけのとき（と手のひら）は、左ドラッグでそのまま見て回れるようにする
    panButtons: readOnly || tool === 'hand' ? [0, 1] : [1],
    focusable: !readOnly,
    cursor: tool === 'select' || tool === 'hand' ? tool : 'place',
  }
}
