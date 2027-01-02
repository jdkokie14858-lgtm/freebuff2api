// Tests for the catalog client: credentials, device registration and signing,
// catalog/session parsing and model resolution. All HTTP is a mock fetch.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  createFreebuffClient,
  deviceSignatureHeaders,
  loadCredentials,
} from '../src/catalog.js'

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff2api-test-'))
}

function mockFetch(responses: Array<{ path: string; status?: number; body: unknown }>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const impl = (async (url: string | URL, init: RequestInit = {}) => {
    const pathname = new URL(String(url)).pathname
    calls.push({ url: String(url), init })
    const match = responses.find((r) => r.path === pathname)
    if (!match) {
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 })
    }
    return new Response(JSON.stringify(match.body), { status: match.status ?? 200 })
  }) as typeof fetch
  return { impl, calls }
}

const CATALOG_BODY = {
  protocol: 1,
  version: 'test-1',
  issuedAt: Date.now(),
  refreshAt: Date.now() + 120_000,
  fetchId: 'fetch-123',
  recommendedKey: 'm-8db1ccbba6',
  rows: [
    {
      key: 'm-8db1ccbba6',
      handle: 'fbm1.abc123',
      displayName: 'DeepSeek V4.1 Flash',
      tagline: 'fast default',
      badges: [],
      multimodal: true,
      premium: true,
      dataUse: 'service',
      access: 'open',
      contextWindow: 1_048_576,
      sortOrder: 1,
      efforts: ['low', 'medium', 'high'],
      defaultEffort: 'low',
      reasoningEffort: 'low',
      placement: { section: 'premium', order: 0, recommended: true },
    },
    {
      key: 'm-61c4e07427',
      handle: 'fbm1.locked456',
      displayName: 'Claude Opus 5.5 (early access)',
      tagline: '',
      badges: [],
      multimodal: true,
      premium: false,
      dataUse: 'training',
      access: 'locked',
      sortOrder: 2,
    },
    {
      key: 'm-openslater',
      handle: 'fbm1.later789',
      displayName: 'Coming Soon',
      tagline: '',
      badges: [],
      multimodal: false,
      premium: false,
      dataUse: 'service',
      access: 'open',
      opensAt: Date.now() + 86_400_000,
      sortOrder: 3,
    },
  ],
}

const SESSION_BODY = {
  status: 'ok',
  freebucks: {
    balance: 320,
    prices: { 'm-8db1ccbba6': 10 },
    planRequiredModelIds: ['m-61c4e07427'],
  },
}

describe('loadCredentials()', () => {
  it('prefers FREEBUFF_AUTH_TOKEN from the environment', () => {
    process.env.FREEBUFF_AUTH_TOKEN = 'env-token'
    try {
      const credential = loadCredentials(tmpDir())
      assert.equal(credential?.authToken, 'env-token')
      assert.equal(credential?.source, 'env')
    } finally {
      delete process.env.FREEBUFF_AUTH_TOKEN
    }
  })

  it('reads credentials.json the way the official CLI writes it', () => {
    const dir = tmpDir()
    fs.writeFileSync(path.join(dir, 'credentials.json'), JSON.stringify({
      default: { authToken: 'file-token', id: 'user-1', email: 'a@b.c' },
    }))
    const credential = loadCredentials(dir)
    assert.equal(credential?.authToken, 'file-token')
    assert.equal(credential?.email, 'a@b.c')
    assert.ok(credential?.source?.endsWith('credentials.json'))
  })

  it('returns null when nothing is present', () => {
    assert.equal(loadCredentials(tmpDir()), null)
  })
})

describe('createFreebuffClient()', () => {
  it('registers a device key, fetches the catalog and session, and maps rows', async () => {
    const { impl, calls } = mockFetch([
      { path: '/api/v1/freebuff/device-keys', body: { keyId: 'devkey-1' } },
      { path: '/api/v1/freebuff/models', body: CATALOG_BODY },
      { path: '/api/v1/freebuff/session', body: SESSION_BODY },
    ])
    const client = createFreebuffClient(
      { authToken: 'tok', id: 'user-1' },
      { fetchImpl: impl, baseUrl: 'https://api.test', configDirOverride: tmpDir() },
    )

    const snapshot = await client.snapshot({ force: true })
    // Locked rows and not-yet-open rows are never offered.
    assert.deepEqual(snapshot.models.map((m) => m.id), ['deepseek-v4-1-flash'])
    const model = snapshot.models[0]
    assert.equal(model.key, 'm-8db1ccbba6')
    assert.equal(model.handle, 'fbm1.abc123')
    assert.equal(model.price, 10)
    assert.equal(model.contextWindow, 1_048_576)
    assert.equal(model.multimodal, true)
    assert.equal(model.section, 'premium')
    assert.deepEqual(model.efforts, ['low', 'medium', 'high'])
    assert.equal(model.defaultEffort, 'low')
    assert.equal(model.reasoningEffort, 'low')
    assert.equal(model.recommended, true)
    assert.equal(model.premium, true)
    assert.equal(snapshot.recommendedKey, 'm-8db1ccbba6')
    assert.equal(snapshot.balance, 320)
    assert.equal(snapshot.refreshAt, CATALOG_BODY.refreshAt)

    const register = calls.find((c) => c.url.endsWith('/api/v1/freebuff/device-keys'))
    assert.ok(register, 'device key registration happened')
    assert.equal((JSON.parse(String(register.init.body)) as { client: string }).client, 'cli')

    const catalog = calls.find((c) => c.url.endsWith('/api/v1/freebuff/models'))
    assert.ok(catalog)
    const headers = new Headers(catalog.init.headers as Record<string, string>)
    assert.equal(headers.get('authorization'), 'Bearer tok')
    assert.equal(headers.get('x-freebuff-catalog-protocol'), '1')
    assert.equal(headers.get('x-freebuff-client'), 'cli')
    assert.ok(headers.get('x-freebuff-device-sig'), 'catalog request is device-signed')
  })

  it('caches the snapshot until refreshAt and refetches only when forced', async () => {
    const { impl, calls } = mockFetch([
      { path: '/api/v1/freebuff/device-keys', body: { keyId: 'devkey-1' } },
      { path: '/api/v1/freebuff/models', body: CATALOG_BODY },
      { path: '/api/v1/freebuff/session', body: SESSION_BODY },
    ])
    const client = createFreebuffClient(
      { authToken: 'tok' },
      { fetchImpl: impl, baseUrl: 'https://api.test', configDirOverride: tmpDir() },
    )
    await client.snapshot()
    await client.snapshot() // served from cache
    const catalogCalls = calls.filter((c) => c.url.endsWith('/api/v1/freebuff/models'))
    assert.equal(catalogCalls.length, 1)
  })

  it('resolves models by key, handle, id and name', async () => {
    const { impl } = mockFetch([
      { path: '/api/v1/freebuff/device-keys', body: { keyId: 'devkey-1' } },
      { path: '/api/v1/freebuff/models', body: CATALOG_BODY },
      { path: '/api/v1/freebuff/session', body: SESSION_BODY },
    ])
    const client = createFreebuffClient(
      { authToken: 'tok' },
      { fetchImpl: impl, baseUrl: 'https://api.test', configDirOverride: tmpDir() },
    )
    const models = (await client.snapshot()).models
    assert.equal(client.modelFrom('m-8db1ccbba6', models)?.id, 'deepseek-v4-1-flash')
    assert.equal(client.modelFrom('fbm1.abc123', models)?.id, 'deepseek-v4-1-flash')
    assert.equal(client.modelFrom('deepseek-v4-1-flash', models)?.key, 'm-8db1ccbba6')
    assert.equal(client.modelFrom('DeepSeek V4.1 Flash', models)?.key, 'm-8db1ccbba6')
    assert.equal(client.modelFrom('freebuff/deepseek-v4-1-flash', models)?.key, 'm-8db1ccbba6')
    assert.equal(client.modelFrom('freebuff/m-8db1ccbba6', models)?.id, 'deepseek-v4-1-flash')
    assert.equal(client.modelFrom('unknown-model', models), null)
    assert.equal(client.modelFrom(undefined, models)?.id, 'deepseek-v4-1-flash')
  })
})

describe('deviceSignatureHeaders()', () => {
  it('signs the documented freebuff-device-v1 payload', () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
    const privateKeyB64 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
    const keyId = 'devkey-1'
    const now = 1_767_225_600_000
    const headers = deviceSignatureHeaders({
      privateKeyBase64: privateKeyB64,
      keyId,
      method: 'GET',
      pathname: '/api/v1/freebuff/models',
      bodyText: null,
      fetchId: 'fetch-123',
      nowMs: now,
    })
    assert.equal(headers['x-freebuff-device-key'], keyId)
    assert.equal(headers['x-freebuff-device-ts'], String(now))

    const payload = ['freebuff-device-v1', 'GET', '/api/v1/freebuff/models', String(now), crypto.createHash('sha256').update('').digest('hex'), 'fetch-123'].join('\n')
    const signature = Buffer.from(headers['x-freebuff-device-sig'], 'base64url')
    const ok = crypto.verify(null, Buffer.from(payload, 'utf8'), publicKey, signature)
    assert.equal(ok, true)
  })

  it('returns no headers without a registered key', () => {
    assert.deepEqual(deviceSignatureHeaders({ method: 'GET', pathname: '/', bodyText: null, fetchId: '' }), {})
  })
})
