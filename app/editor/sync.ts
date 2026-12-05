// サーバー（BoardRoom）との同期。正本に、まだ確認されていない自分の操作を重ねて表示する。
// 操作の適用（commit）と undo / redo もここ: 楽観的な反映・送信・履歴が 1 つの流れになっている
import { type Board, emptyBoard } from '../board/model'
import { applyOps, diff, type Op, patchOp, withIds } from '../board/ops'
import type { ClientMessage, ServerMessage } from '../board/protocol'
import { bindAutoPlace, schedulePlacement } from './autoPlace'
import { closeReason } from './closeReason'
import { History } from './history'
import { emit, getState, resetState } from './state'

type Pending = { batch: number; ops: Op[]; resolve: () => void; reject: (e: Error) => void }

/** 自分の操作として undo できる数 */
const HISTORY_LIMIT = 200

let confirmed: Board = emptyBoard()
let pending: Pending[] = []
let seq = 0
let clientId = ''
let socket: WebSocket | null = null
const history = new History()
let stopConnection: (() => void) | undefined

function send(msg: ClientMessage) {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg))
}

// 自動配置の結果は履歴に残さずに確定させる
bindAutoPlace({ commit: (ops) => tryCommit(ops, { record: false }), send })

/** 正本に未確認の操作を重ね直す。適用できなくなった操作（他の人が消した要素への変更など）は捨てる */
function rebuild() {
  let b = confirmed
  pending = pending.filter((p) => {
    try {
      b = applyOps(b, p.ops).board
      return true
    } catch (e) {
      p.reject(e as Error)
      return false
    }
  })
  emit({ board: b })
  schedulePlacement()
}

function onMessage(msg: ServerMessage) {
  switch (msg.type) {
    case 'hello':
      clientId = msg.client
      emit({ primary: msg.primary })
      // 切断中に溜まった操作を送り直す（適用済みのものはサーバー側で id 重複として弾かれる）
      for (const p of pending) send({ type: 'ops', batch: p.batch, ops: p.ops })
      break
    case 'role':
      emit({ primary: msg.primary })
      schedulePlacement()
      break
    case 'state':
      confirmed = msg.board
      if (msg.ack?.client === clientId) {
        const done = pending.filter((p) => p.batch <= msg.ack!.batch)
        pending = pending.filter((p) => p.batch > msg.ack!.batch)
        done.forEach((p) => p.resolve())
      }
      // エージェントの変更も自分の undo で戻せるようにする
      if (msg.change?.by === 'agent') history.push({ before: msg.change.before, after: msg.change.after })
      else if (msg.change) history.refresh(msg.change.after)
      if (!getState().loaded) emit({ loaded: true })
      rebuild()
      break
    case 'deleted':
      emit({ closed: closeReason(4404, getState().readOnly) })
      stopConnection?.()
      break
    case 'error': {
      const p = pending.find((x) => x.batch === msg.batch)
      pending = pending.filter((x) => x.batch !== msg.batch)
      history.dropBatch(msg.batch)
      p?.reject(new Error(msg.message))
      console.warn('[jam] rejected by server:', msg.message)
      rebuild()
      break
    }
  }
}

/**
 * ボードにつなぐ。`path` は編集なら `/api/boards/:id/ws`、共有リンクなら `/api/public/:publicId/ws`。
 * 戻り値で接続を閉じる
 */
export function connect(path: string, opts: { readOnly?: boolean } = {}) {
  confirmed = emptyBoard()
  pending = []
  history.clear()
  resetState(!!opts.readOnly)

  let retry = 1000
  let stopped = false
  let timer: number | undefined
  const open = () => {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`)
    socket = ws
    ws.onopen = () => {
      retry = 1000
      emit({ connected: true })
    }
    ws.onmessage = (ev) => onMessage(JSON.parse(ev.data as string) as ServerMessage)
    ws.onclose = async (ev) => {
      if (socket === ws) socket = null
      emit({ connected: false, primary: false })
      const byCode = closeReason(ev.code, getState().readOnly)
      if (byCode) return emit({ closed: byCode })
      if (stopped) return
      // つながらない理由がボードの削除やログアウトなら、再接続しても無駄なので止める
      const status = await fetch(path).then((r) => r.status).catch(() => 0)
      const byStatus = closeReason(status, getState().readOnly)
      if (byStatus) return emit({ closed: byStatus })
      if (stopped) return
      timer = window.setTimeout(open, retry)
      retry = Math.min(retry * 2, 10000)
    }
  }
  open()
  stopConnection = () => {
    stopped = true
    clearTimeout(timer)
    socket?.close()
    socket = null
  }
  return stopConnection
}

// ---------------------------------------------------------------------------
// 操作

/**
 * 操作をまとめて適用する（楽観的に表示へ反映し、サーバーへ送る）。
 * 不正なら例外。戻り値の done はサーバーが受け付けたら resolve する。
 */
export function commit(ops: Op[], opts: { record?: boolean } = {}): { ids: string[]; done: Promise<void> } {
  // 共有リンクの表示は読むだけ。UI 側でも操作を出さないが、ここが最後の関所
  if (getState().readOnly) throw new Error('このボードは閲覧のみです')
  const before = getState().board
  const full = withIds(before, ops)
  const { board, ids } = applyOps(before, full)
  const batch = ++seq
  const change = diff(before, board)
  if (opts.record !== false && change) history.push({ batch, ...change }, HISTORY_LIMIT)
  let resolve!: () => void
  let reject!: (e: Error) => void
  const done = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  done.catch(() => {}) // 呼び出し側が待たなくても未処理にしない
  pending.push({ batch, ops: full, resolve, reject })
  send({ type: 'ops', batch, ops: full })
  emit({ board })
  schedulePlacement()
  return { ids, done }
}

/** 失敗してもコンソールに出すだけにする。失敗したら undefined */
function attempt<T>(label: string, f: () => T): T | undefined {
  try {
    return f()
  } catch (e) {
    console.warn(label, (e as Error).message)
    return undefined
  }
}

/** UI から使う: 失敗してもコンソールに出すだけ */
export function tryCommit(ops: Op[], opts?: { record?: boolean }) {
  return attempt('[jam]', () => commit(ops, opts).ids) ?? []
}

export function undo() {
  history.undo((p) => !!attempt('[jam] undo failed:', () => commit([patchOp(p)], { record: false })))
}

export function redo() {
  history.redo((p) => !!attempt('[jam] redo failed:', () => commit([patchOp(p)], { record: false })))
}
