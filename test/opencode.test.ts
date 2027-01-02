// Tests for the generated OpenCode V2 provider configuration.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { FALLBACK_MODELS } from '../src/models.js'
import { buildOpenCodeConfig, modelReasoningCapability } from '../src/opencode.js'

describe('buildOpenCodeConfig()', () => {
  it('emits the OpenCode V2 providers shape with the compatible provider package', () => {
    const config = buildOpenCodeConfig({
      baseUrl: 'http://127.0.0.1:28765/v1',
      apiKey: 'test-key',
      models: FALLBACK_MODELS,
      recommendedKey: 'm-61c26317cc',
    }) as Record<string, any>
    assert.equal(config.$schema, 'https://opencode.ai/config.json')
    assert.equal(config.provider, undefined)
    assert.equal(config.model, 'freebuff/deepseek-v4-1-flash-efficient')
    const provider = config.providers.freebuff
    assert.equal(provider.package, '@opencode/ai/providers/openai-compatible')
    assert.equal(provider.settings.baseURL, 'http://127.0.0.1:28765/v1')
    assert.equal(provider.settings.apiKey, 'test-key')
    assert.equal(Object.keys(provider.models).length, FALLBACK_MODELS.length)
  })

  it('maps model capabilities, limits and reasoning effort ladders', () => {
    const config = buildOpenCodeConfig({
      baseUrl: 'http://127.0.0.1:28765/v1',
      apiKey: 'test-key',
      models: FALLBACK_MODELS,
    }) as Record<string, any>
    const models = config.providers.freebuff.models
    const flash = models['deepseek-v4-1-flash']
    assert.equal(flash.name, 'DeepSeek V4.1 Flash')
    assert.equal(flash.modelID, 'deepseek-v4-1-flash')
    assert.deepEqual(flash.capabilities.reasoning.effort, ['minimal', 'low', 'high'])
    assert.equal(flash.capabilities.tools, false)
    assert.deepEqual(flash.capabilities.input, ['text'])
    assert.deepEqual(flash.capabilities.output, ['text'])
    assert.equal(flash.compatibility.reasoningField, 'reasoning_content')
    assert.equal(flash.compatibility.requireReasoning, false)
    assert.equal(flash.limit.context, 1_048_576)

    const solar = models['solar-mini-4-5']
    assert.deepEqual(solar.capabilities.input, ['text'])
    assert.equal(solar.capabilities.reasoning.supported, false)
  })

  it('distinguishes effort ladders from fixed reasoning rows', () => {
    assert.deepEqual(
      modelReasoningCapability({ ...FALLBACK_MODELS[0], efforts: ['low', 'high'] }),
      { supported: true, effort: ['low', 'high'] },
    )
    assert.deepEqual(
      modelReasoningCapability({ ...FALLBACK_MODELS[0], efforts: undefined, reasoningEffort: 'low' }),
      { supported: true },
    )
    assert.deepEqual(
      modelReasoningCapability({ ...FALLBACK_MODELS[0], efforts: undefined, reasoningEffort: undefined, defaultEffort: undefined }),
      { supported: false },
    )
  })
})
