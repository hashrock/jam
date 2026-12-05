// サーバーとの接続を再開できない理由。WebSocket の終了コード（4xxx）と、
// 確認のために叩いた HTTP のステータスは番号が重ならないので 1 つの表で引く

const DELETED = 'このボードは削除されました'
const UNPUBLISHED = 'このボードの公開は終了しました'

const REASONS: Record<number, (readOnly: boolean) => string> = {
  /** WebSocket: ボードが削除された */
  4404: () => DELETED,
  /** WebSocket: 公開をやめた（閲覧タブだけ切られる） */
  4403: () => UNPUBLISHED,
  /** HTTP: ボードが無い（閲覧なら公開が終わった） */
  404: (readOnly) => (readOnly ? UNPUBLISHED : 'このボードは見つかりません（削除された可能性があります）'),
  /** HTTP: ログインが切れた */
  401: () => 'ログインが切れました。ページを再読み込みしてください',
}

/** 再接続しても無駄な理由ならその文言、そうでなければ null（再接続を続ける） */
export function closeReason(codeOrStatus: number, readOnly: boolean): string | null {
  return REASONS[codeOrStatus]?.(readOnly) ?? null
}
