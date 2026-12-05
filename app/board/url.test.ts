/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isUrlOnly, isWebUrl, normalizeUrl, URL_RE } from './url.ts'

test('isWebUrl: http / https だけ通す（大文字小文字は問わない）', () => {
  assert.ok(isWebUrl('https://a.com'))
  assert.ok(isWebUrl('HTTP://a.com'))
  assert.ok(!isWebUrl('javascript:alert(1)'))
  assert.ok(!isWebUrl('a.com'))
})

test('isUrlOnly: 空白を含まない URL 1つだけ', () => {
  assert.ok(isUrlOnly('https://a.com/x?y=1'))
  assert.ok(!isUrlOnly('see https://a.com'))
  assert.ok(!isUrlOnly('https://a.com b'))
})

test('normalizeUrl: スキームが無ければ https:// を補い、前後の空白を落とす', () => {
  assert.equal(normalizeUrl(' example.com/foo '), 'https://example.com/foo')
  assert.equal(normalizeUrl('http://a.com'), 'http://a.com')
  assert.equal(normalizeUrl('mailto:a@b.c'), 'mailto:a@b.c')
  assert.equal(normalizeUrl('  '), '')
})

test('URL_RE: 文中の URL を閉じ括弧の手前まで拾う', () => {
  assert.equal('(see https://a.com/x) ok'.match(URL_RE)?.[0], 'https://a.com/x')
})
