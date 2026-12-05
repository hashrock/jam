/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closeReason } from './closeReason.ts'

test('WebSocket の終了コード', () => {
  assert.equal(closeReason(4404, false), 'このボードは削除されました')
  assert.equal(closeReason(4404, true), 'このボードは削除されました')
  assert.equal(closeReason(4403, true), 'このボードの公開は終了しました')
})

test('HTTP のステータス。404 は閲覧かどうかで文言が変わる', () => {
  assert.equal(closeReason(404, false), 'このボードは見つかりません（削除された可能性があります）')
  assert.equal(closeReason(404, true), 'このボードの公開は終了しました')
  assert.equal(closeReason(401, false), 'ログインが切れました。ページを再読み込みしてください')
})

test('それ以外は再接続を続ける', () => {
  for (const n of [0, 200, 426, 500, 1000, 1006]) assert.equal(closeReason(n, false), null, String(n))
})
