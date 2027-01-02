// End-to-end tests for the HTTP bridge with a stubbed CLI helper.
// FREEBUFF_CLI_HELPER points at test/stubs/fake-helper.py, so no real Freebuff
// account or CLI is needed; the catalog falls back to the bundled snapshot.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, before, describe, it } from 'node:test'

process.env.FREEBUFF_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff2api-bridge-'))
process.env.FREEBUFF_AUTH_TOKEN = 'test-token'
process.env.FREEBUFF_PYTHON = 'python3'
// Route the CLI runner at the stub helper instead of the real PTY driver.
process.env.FREEBUFF_CLI_HELPER = fileURLToPath(new URL('./stubs/fake-helper.py', import.meta.url))
process.env.FREEBUFF_CLI_CWD = process.env.FREEBUFF_CONFIG_DIR
process.env.FREEBUFF_CLI_TIMEOUT_MS = '60000'
// Keep tests offline and hermetic: the catalog endpoint is unreachable
// (instant refusal), so the bridge falls back to its bundled snapshot.
process.env.FREEBUFF_API_BASE = 'http://127.0.0.1:9'
// Keep the prompt passed to the helper byte-identical to the request's.
process.env.FREEBUFF_NO_ATTRIBUTION = '0'

const { createBridge } = await import('../src/bridge.js')
const { FALLBACK_MODELS } = await import('../src/models.js')

const API_KEY = 'test-bridge-key'
let baseUrl = ''
let close: () => Promise<void> = async () => {}

before(async () => {
  const bridge = await createBridge({ port: 0, host: '127.0.0.1', apiKey: API_KEY })
  const address = bridge.address() as { port: number }
  baseUrl = `http://127.0.0.1:${address.port}`
  close = bridge.close
})

after(async () => {
  if (close) await close()
})

describe('GET endpoints', () => {
  it('describes itself at /', async () => {
    const res = await fetch(`${baseUrl}/`)
    const body = await res.json() as Record<string, unknown>
    assert.equal(res.status, 200)
    assert.equal(body.name, 'freebuff2api')
    assert.equal(body.chat, 'official-cli')
  })

  it('reports login state at /health', async () => {
    const res = await fetch(`${baseUrl}/health`)
    const body = await res.json() as Record<string, unknown>
    assert.equal(res.status, 200)
    assert.equal(body.loggedIn, true)
    assert.ok(Number(body.models) >= FALLBACK_MODELS.length)
  })

  it('lists models with metadata', async () => {
    const res = await fetch(`${baseUrl}/v1/models`)
    const body = await res.json() as { object: string; data: Array<Record<string, unknown>> }
    assert.equal(body.object, 'list')
    assert.ok(body.data.length >= FALLBACK_MODELS.length)
    const flash = body.data.find((m) => m.id === 'deepseek-v4-1-flash')
    assert.ok(flash)
    assert.equal(flash.owned_by, 'freebuff')
    assert.equal(flash.context_window, 1_048_576)
  })

  it('404s unknown routes', async () => {
    const res = await fetch(`${baseUrl}/v1/nope`)
    assert.equal(res.status, 404)
  })
})

describe('API key protection', () => {
  it('rejects chat requests without the key', async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'solar-mini-4-5', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(res.status, 401)
  })

  it('rejects chat requests with a wrong key', async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${crypto.randomBytes(8).toString('hex')}` },
      body: JSON.stringify({ model: 'solar-mini-4-5', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(res.status, 401)
  })
})

describe('POST /v1/chat/completions', () => {
  it('answers non-streaming through the CLI helper', async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}`, 'x-freebuff-session': 'session-1' },
      body: JSON.stringify({
        model: 'deepseek-v4-1-flash',
        messages: [{ role: 'user', content: 'Say hello to the integration test' }],
      }),
    })
    assert.equal(res.status, 200)
    const body = await res.json() as {
      object: string
      model: string
      choices: Array<{ message: { role: string; content: string }, finish_reason: string }>
    }
    assert.equal(body.object, 'chat.completion')
    assert.equal(body.model, 'deepseek-v4-1-flash')
    assert.match(body.choices[0].message.content, /Echo: Say hello to the integration tes/)
    assert.equal(body.choices[0].finish_reason, 'stop')
  })

  it('accepts provider-prefixed ids and forwards reasoning effort', async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({
        model: 'freebuff/deepseek-v4-1-flash',
        reasoning_effort: 'high',
        messages: [{ role: 'user', content: 'Think carefully' }],
      }),
    })
    assert.equal(res.status, 200)
    const body = await res.json() as {
      model: string
      choices: Array<{ message: { content: string } }>
    }
    assert.equal(body.model, 'deepseek-v4-1-flash')
    assert.match(body.choices[0].message.content, /Effort: high\./)
  })

  it('rejects an unsupported reasoning effort', async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({
        model: 'deepseek-v4-1-flash',
        reasoning_effort: 'ultra',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    })
    assert.equal(res.status, 400)
  })

  it('answers streaming with SSE chunks and [DONE]', async () => {
    const res = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({
        model: 'solar-mini-4-5',
        stream: true,
        messages: [{ role: 'user', content: 'Stream please' }],
      }),
    })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/)
    const raw = await res.text()
    assert.ok(raw.includes('"reasoning_content"'))
    assert.ok(raw.includes('"content"'))
    assert.ok(raw.endsWith('data: [DONE]\n\n'))
    assert.ok(raw.includes('"finish_reason":"stop"'))
  })

  it('rejects unknown models and empty prompts', async () => {
    const missing = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ model: 'definitely-not-a-model', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(missing.status, 400)

    const empty = await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}` },
      body: JSON.stringify({ model: 'solar-mini-4-5', messages: [{ role: 'system', content: 'probe' }] }),
    })
    assert.equal(empty.status, 400)
  })

  it('remembers the Freebuff chat per client session', async () => {
    await fetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${API_KEY}`, 'x-freebuff-session': 'session-map-test' },
      body: JSON.stringify({ model: 'solar-mini-4-5', messages: [{ role: 'user', content: 'remember me' }] }),
    })
    const mapFile = path.join(process.env.FREEBUFF_CONFIG_DIR!, '.freebuff2api-sessions.json')
    const map = JSON.parse(fs.readFileSync(mapFile, 'utf8')) as Record<string, string>
    assert.equal(map['session-map-test'], 'fake-chat-0001')
  })
})
