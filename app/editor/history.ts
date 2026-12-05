// undo / redo の履歴。1 項目 = 1 回の commit（またはエージェントの 1 回の apply）の変更前後
import { isPlaced, type Patch } from '../board/model.ts'

export type HistoryEntry = { batch?: number; before: Patch; after: Patch }

export class History {
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []

  /** 新しい変更を積み、やり直しの列は捨てる。limit を超えた古い分は落とす */
  push(entry: HistoryEntry, limit = Infinity) {
    this.past.push(entry)
    if (this.past.length > limit) this.past.shift()
    this.future = []
  }

  /** 戻す。apply が失敗（false）したら、その項目は捨てる */
  undo(apply: (p: Patch) => boolean) {
    const h = this.past.pop()
    if (h && apply(h.before)) this.future.push(h)
  }

  /** やり直す。apply が失敗（false）したら、その項目は捨てる */
  redo(apply: (p: Patch) => boolean) {
    const h = this.future.pop()
    if (h && apply(h.after)) this.past.push(h)
  }

  /** サーバーに拒否されたバッチの項目を消す */
  dropBatch(batch: number) {
    this.past = this.past.filter((h) => h.batch !== batch)
  }

  /**
   * 自動配置で座標が決まったら、未配置のまま記録された履歴の「変更後」も差し替える。
   * そうしないと redo で未配置に戻り、別の並びに配置し直されてしまう。
   */
  refresh(after: Patch) {
    for (const h of [...this.past.slice(-10), ...this.future.slice(-10)]) {
      for (const [id, el] of Object.entries(after.elements)) {
        const rec = h.after.elements[id]
        if (el && rec && !isPlaced(rec)) h.after.elements[id] = el
      }
    }
  }

  clear() {
    this.past = []
    this.future = []
  }
}
