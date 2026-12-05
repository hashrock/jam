// ブラウザ側の状態の入れ物。React からは useBoardState で読む。
// 書き換えは sync.ts（盤面・接続）、autoPlace.ts（実寸）、store.ts（UI 操作）が emit で行う
import { useSyncExternalStore } from 'react'
import type { Size } from '../board/layout'
import { type Board, type ElType, emptyBoard } from '../board/model'

export type Overlay = Partial<{ x: number; y: number; w: number; h: number }>

/** 選択・手のひら、または次のクリックで置く要素の種類 */
export type Tool = 'select' | 'hand' | ElType

export type State = {
  /** 表示中の盤面 = 正本 + 未確認の自分の操作 */
  board: Board
  /** ドラッグ・リサイズ中の仮の位置と大きさ（確定時に commit する） */
  overlay: ReadonlyMap<string, Overlay>
  selected: ReadonlySet<string>
  editing: string | null
  measured: ReadonlyMap<string, Size>
  connected: boolean
  /** 自動配置を担当するタブか */
  primary: boolean
  /** サーバーとの接続を再開できない理由（ボード削除など） */
  closed: string | null
  /** 最初の盤面が届いたか */
  loaded: boolean
  /** 共有リンクから開いた閲覧専用の表示か（操作は一切送らない） */
  readOnly: boolean
  tool: Tool
}

const initial = (): State => ({
  board: emptyBoard(),
  overlay: new Map(),
  selected: new Set(),
  editing: null,
  measured: new Map(),
  connected: false,
  primary: false,
  closed: null,
  loaded: false,
  readOnly: false,
  tool: 'select',
})

let state = initial()
const listeners = new Set<() => void>()

export function emit(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

/** 接続し直すときに、すべてを初期状態に戻す */
export function resetState(readOnly: boolean) {
  state = { ...initial(), readOnly }
  listeners.forEach((l) => l())
}

export const getState = () => state
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}
export function useBoardState<T>(select: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

/** 盤面を変えられるか（共有リンクの閲覧では false） */
export const useCanEdit = () => useBoardState((s) => !s.readOnly)
