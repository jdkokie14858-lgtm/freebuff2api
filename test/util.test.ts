// Unit tests for the pure helpers in src/util.ts.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  buildCompletion,
  contentToText,
  errorResult,
  keyMatches,
  normalizeName,
  parseBody,
  promptFromMessages,
  requestKey,
  requestedEffort,
  shouldRunCLI,
  slug,
  stripProviderPrefix,
} from '../src/util.js'

describe('slug()', () => {
  it('slugifies display names', () => {
    assert.equal(slug('DeepSeek V4.1 Flash'), 'deepseek-v4-1-flash')
    assert.equal(slug('GPT-6.2'), 'gpt-6-2')
    assert.equal(slug('gpt-oss-3 240B'), 'gpt-oss-3-240b')
    assert.equal(slug('  --  '), '')
  })
})

describe('normalizeName()', () => {
  it('normalizes punctuation and case', () => {
    assert.equal(normalizeName('GPT-6.2'), 'gpt 6 2')
    assert.equal(normalizeName('MiMo 2.7 Max'), normalizeName('mimo 2\u00b77 max'))
  })
})

describe('stripProviderPrefix()', () => {
  it('strips known provider prefixes only', () => {
    assert.equal(stripProviderPrefix('freebuff/deepseek-v4-1-flash'), 'deepseek-v4-1-flash')
    assert.equal(stripProviderPrefix('freebuff2api:solar-pro-4'), 'solar-pro-4')
    assert.equal(stripProviderPrefix('deepseek-v4-1-flash'), 'deepseek-v4-1-flash')
    assert.equal(stripProviderPrefix('other/model'), 'other/model')
  })
})

describe('requestedEffort()', () => {
  it('reads reasoning effort fields from OpenAI requests', () => {
    assert.equal(requestedEffort({ reasoning_effort: 'High' }), 'high')
    assert.equal(requestedEffort({ reasoningEffort: 'low' }), 'low')
    assert.equal(requestedEffort({ reasoning: { effort: 'max' } }), 'max')
    assert.equal(requestedEffort({ reasoning: 'minimal' }), 'minimal')
    assert.equal(requestedEffort({}), '')
  })
})

describe('contentToText()', () => {
  it('joins text parts and strings', () => {
    assert.equal(contentToText('hello'), 'hello')
    assert.equal(contentToText([{ type: 'text', text: 'a' }, 'b', null, { type: 'image_url' }]), 'ab')
    assert.equal(contentToText(null), '')
  })
})

describe('promptFromMessages()', () => {
  it('takes the latest user message and drops system noise', () => {
    const prompt = promptFromMessages([
      { role: 'system', content: 'you are a coding agent' },
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'reply' },
      { role: 'user', content: 'second\n with\tspaces' },
    ])
    assert.equal(prompt, 'second with spaces')
  })

  it('collapses whitespace and truncates very long prompts', () => {
    const prompt = promptFromMessages([{ role: 'user', content: 'x'.repeat(20_000) }])
    assert.equal(prompt.length, 16_000)
  })

  it('returns empty for system-only transcripts', () => {
    assert.equal(promptFromMessages([{ role: 'system', content: 'hi' }]), '')
    assert.equal(promptFromMessages([]), '')
  })
})

describe('shouldRunCLI()', () => {
  it('allows a real user prompt', () => {
    assert.equal(shouldRunCLI({ messages: [{ role: 'user', content: 'fix the test' }] }), true)
  })

  it('refuses probes, health checks and system-only bodies', () => {
    assert.equal(shouldRunCLI({}), false)
    assert.equal(shouldRunCLI({ messages: [] }), false)
    assert.equal(shouldRunCLI({ messages: [{ role: 'system', content: 'probe' }] }), false)
    assert.equal(shouldRunCLI({ messages: [{ role: 'user', content: '   ' }] }), false)
  })
})

describe('keyMatches()', () => {
  it('accepts everything when no key is configured', () => {
    assert.equal(keyMatches('anything', ''), true)
    assert.equal(keyMatches('', ''), true)
  })

  it('compares exactly', () => {
    assert.equal(keyMatches('abc', 'abc'), true)
    assert.equal(keyMatches('abc', 'abd'), false)
    assert.equal(keyMatches('abcd', 'abc'), false)
    assert.equal(keyMatches('', 'abc'), false)
  })
})

describe('requestKey()', () => {
  it('reads the bearer token or the x-api-key header', () => {
    assert.equal(requestKey({ authorization: 'Bearer tok' }), 'tok')
    assert.equal(requestKey({ 'x-api-key': 'tok2' }), 'tok2')
    assert.equal(requestKey({}), '')
  })
})

describe('parseBody()', () => {
  it('parses objects and rejects other JSON', () => {
    assert.deepEqual(parseBody('{"a":1}'), { a: 1 })
    assert.deepEqual(parseBody(''), {})
    assert.equal(parseBody('[1,2]'), null)
    assert.equal(parseBody('nope'), null)
  })
})

describe('buildCompletion()', () => {
  it('builds an OpenAI chat.completion body', () => {
    const body = buildCompletion({ text: 'answer', reasoning: 'thought', finishReason: 'stop', usage: null }, 'deepseek-v4-1-flash') as Record<string, any>
    assert.equal(body.object, 'chat.completion')
    assert.equal(body.model, 'deepseek-v4-1-flash')
    assert.equal(body.choices[0].message.content, 'answer')
    assert.equal(body.choices[0].message.reasoning_content, 'thought')
    assert.equal(body.choices[0].finish_reason, 'stop')
    assert.ok(body.id.startsWith('chatcmpl-'))
    assert.ok(body.created > 0)
  })
})

describe('errorResult()', () => {
  it('maps statuses and defaults to 502', () => {
    assert.equal(errorResult({ status: 401, message: 'nope' }).status, 401)
    assert.equal(errorResult(new Error('boom')).status, 502)
    const body = errorResult(new Error('boom')).body as any
    assert.equal(body.error.type, 'upstream_error')
  })
})
