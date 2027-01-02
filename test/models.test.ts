// Sanity checks for the bundled fallback catalog snapshot.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FALLBACK_MODELS } from '../src/models.js'

describe('FALLBACK_MODELS', () => {
  it('is non-empty and well-formed', () => {
    assert.ok(FALLBACK_MODELS.length >= 9)
    for (const model of FALLBACK_MODELS) {
      assert.match(model.id, /^[a-z0-9-]+$/)
      assert.match(model.key, /^m-[0-9a-f]+$/)
      assert.ok(model.name.length > 0)
      assert.ok(model.contextWindow > 0)
      assert.equal(model.access, 'open')
    }
  })

  it('has unique ids and keys', () => {
    const ids = new Set(FALLBACK_MODELS.map((m) => m.id))
    const keys = new Set(FALLBACK_MODELS.map((m) => m.key))
    assert.equal(ids.size, FALLBACK_MODELS.length)
    assert.equal(keys.size, FALLBACK_MODELS.length)
  })

  it('contains the documented default model and reasoning ladders', () => {
    assert.ok(FALLBACK_MODELS.some((m) => m.id === 'deepseek-v4-1-flash'))
    const flash = FALLBACK_MODELS.find((m) => m.id === 'deepseek-v4-1-flash')
    assert.deepEqual(flash?.efforts, ['minimal', 'low', 'high'])
    assert.equal(flash?.defaultEffort, 'low')
    assert.ok(FALLBACK_MODELS.some((m) => m.id === 'solar-mini-4-5'))
  })
})
