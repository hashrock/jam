/// <reference types="node" />
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_COLOR, DEFAULT_WIDTH, EL_TYPES, ELEMENT_SPECS } from './model.ts'

test('ELEMENT_SPECS: 本文のフィールドは受け付けるフィールドに含まれる', () => {
  for (const t of EL_TYPES) {
    const { fields, contentField } = ELEMENT_SPECS[t]
    assert.ok((fields as readonly string[]).includes(contentField), t)
  }
})

test('DEFAULT_WIDTH / DEFAULT_COLOR は ELEMENT_SPECS から導く', () => {
  assert.deepEqual(DEFAULT_WIDTH, { section: 640, note: 240, task: 280, link: 280, box: 160, code: 420, text: 0 })
  assert.equal(DEFAULT_COLOR.note, 'yellow')
  assert.equal(DEFAULT_COLOR.section, 'gray')
  assert.equal(DEFAULT_COLOR.code, undefined)
})
