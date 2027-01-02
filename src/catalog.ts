// Read-only Freebuff catalog client that speaks the official CLI's wire.
//
// Freebuff free mode only works through the official CLI/Desktop apps, so this
// module deliberately does not implement chat calls. It reads the account's
// model catalog and session summary exactly the way the installed `freebuff`
// CLI does (GET /api/v1/freebuff/models + /api/v1/freebuff/session), so the
// model list stays as current as the CLI's own picker. Chat requests are
// handled by src/cli.ts, which types prompts into the real CLI.
//
// Protocol constants follow the official client (CodebuffAI/freebuff,
// common/src/types/freebuff-model-catalog.ts) and the integration notes in
// SimonStnn/freebuff-opencode-plugin (MIT).

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { normalizeName, slug, stripProviderPrefix } from './util.js'
import type {
  CallOptions,
  CallResult,
  CatalogSnapshot,
  Credential,
  FreebuffClient,
  FreebuffModel,
} from './types.js'

/** Version string the official CLI sends; override with FREEBUFF_CLIENT_VERSION. */
export const CLIENT_VERSION = process.env.FREEBUFF_CLIENT_VERSION || '0.2.40'
const USER_AGENT =
  'ai-sdk/openai-compatible/0.0.0-test/codebuff ai-sdk/provider-utils/3.0.25 runtime/browser'

const CATALOG_PATH = '/api/v1/freebuff/models'
const SESSION_PATH = '/api/v1/freebuff/session'
const DEVICE_KEYS_PATH = '/api/v1/freebuff/device-keys'

export function apiBase(): string {
  return (process.env.FREEBUFF_API_BASE || process.env.FREEBUFF_HOST || 'https://www.codebuff.com').replace(/\/+$/, '')
}

export function configDir(): string {
  return process.env.FREEBUFF_CONFIG_DIR || path.join(os.homedir(), '.config', 'manicode')
}

function b64url(buffer: Uint8Array | Buffer): string {
  return Buffer.from(buffer).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function sha256hex(value: unknown): string {
  return crypto.createHash('sha256').update(String(value ?? '')).digest('hex')
}

function errorFrom(res: Response, json: Record<string, unknown> | null, text: string): FreebuffError {
  const code = json?.status || json?.error || json?.code || ''
  const message = json?.message || json?.error || (typeof text === 'string' ? text.slice(0, 300) : '') || `HTTP ${res.status}`
  return new FreebuffError(String(message), { status: res.status, code: String(code), body: json ?? text?.slice(0, 500) })
}

export class FreebuffError extends Error {
  readonly status: number
  readonly code: string
  readonly body: unknown

  constructor(message: string, { status = 0, code = '', body = null }: { status?: number; code?: string; body?: unknown } = {}) {
    super(message)
    this.name = 'FreebuffError'
    this.status = status
    this.code = String(code || '')
    this.body = body
  }
}

/**
 * Find the account's auth token. Sources, in order:
 *  1. FREEBUFF_AUTH_TOKEN environment variable;
 *  2. credentials.json in the CLI config dir, exactly where the official CLI
 *     (`freebuff login`) stores it: `{"default":{"authToken":...}}`.
 */
export function loadCredentials(configDirOverride?: string): Credential | null {
  const fromEnv = process.env.FREEBUFF_AUTH_TOKEN
  if (fromEnv) {
    return {
      authToken: fromEnv,
      id: process.env.FREEBUFF_USER_ID || '',
      email: process.env.FREEBUFF_EMAIL || '',
      name: process.env.FREEBUFF_NAME || '',
      source: 'env',
    }
  }

  const dir = configDirOverride || configDir()
  const file = path.join(dir, 'credentials.json')
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    const raw = (parsed as { default?: Record<string, unknown> } | null)?.default
    if (!raw || typeof raw.authToken !== 'string' || !raw.authToken) return null
    try { fs.chmodSync(file, 0o600) } catch { /* best effort */ }
    return {
      authToken: raw.authToken,
      id: typeof raw.id === 'string' ? raw.id : '',
      email: typeof raw.email === 'string' ? raw.email : '',
      name: typeof raw.name === 'string' ? raw.name : '',
      source: file,
    }
  } catch {
    return null
  }
}

interface DeviceRecord {
  version: number
  publicKey: string
  privateKey: string
  registrations: Record<string, string>
}

function loadDeviceRecord(dir: string): DeviceRecord | null {
  const file = path.join(dir, 'device-key.json')
  try {
    const record: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (!record || typeof record !== 'object') return null
    const raw = record as Partial<DeviceRecord>
    if (!raw.privateKey) return null
    return { version: 1, publicKey: raw.publicKey || '', privateKey: raw.privateKey, registrations: { ...(raw.registrations || {}) } }
  } catch {
    return null
  }
}

function generateDeviceRecord(): DeviceRecord {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  return {
    version: 1,
    publicKey: b64url(publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    registrations: {},
  }
}

function saveDeviceRecord(dir: string, device: DeviceRecord): void {
  const file = path.join(dir, 'device-key.json')
  try {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(device, null, 2)}\n`, { mode: 0o600 })
  } catch { /* best effort: registration then simply repeats next time */ }
}

/**
 * Sign a catalog/session request with the device key, per the official
 * `freebuff-device-v1` payload (newline-joined fields, base64url signature).
 */
export function deviceSignatureHeaders({
  privateKeyBase64,
  keyId,
  method,
  pathname,
  bodyText,
  fetchId,
  nowMs = Date.now(),
}: {
  privateKeyBase64?: string
  keyId?: string
  method: string
  pathname: string
  bodyText: string | null
  fetchId: string
  nowMs?: number
}): Record<string, string> {
  if (!privateKeyBase64 || !keyId) return {}
  const timestamp = String(nowMs)
  const payload = [
    'freebuff-device-v1',
    String(method).toUpperCase(),
    pathname,
    timestamp,
    sha256hex(bodyText ?? ''),
    fetchId || '',
  ].join('\n')
  const key = crypto.createPrivateKey({ key: Buffer.from(privateKeyBase64, 'base64'), format: 'der', type: 'pkcs8' })
  return {
    'x-freebuff-device-key': keyId,
    'x-freebuff-device-ts': timestamp,
    'x-freebuff-device-sig': b64url(crypto.sign(null, Buffer.from(payload, 'utf8'), key)),
  }
}

/**
 * Create a client bound to the credentials found at creation time.
 *
 * @param credential result of loadCredentials(); null throws
 * @param options injectable fetch/base URL/config dir for tests
 */
export function createFreebuffClient(
  credential: Credential | null = loadCredentials(),
  options: { fetchImpl?: typeof fetch; baseUrl?: string; configDirOverride?: string } = {},
): FreebuffClient {
  if (!credential?.authToken) throw new Error('Freebuff is not signed in. Run `freebuff login` first.')
  const fetchImpl = options.fetchImpl || fetch
  const dir = options.configDirOverride || configDir()
  const host = options.baseUrl || apiBase()
  const authToken = credential.authToken
  const scope = `${host} user:${credential.id || ''}`
  const device = loadDeviceRecord(dir) || generateDeviceRecord()
  let fetchId = ''
  let deviceKeyId = device.registrations?.[scope] || ''
  let deviceRegistration: Promise<string> | null = null
  // Cache: the catalog advertises its own refreshAt; never poll faster than 30s.
  let cachedSnapshot: CatalogSnapshot | null = null
  let cachedAt = 0

  async function registerDevice(): Promise<string> {
    if (deviceKeyId) return deviceKeyId
    if (deviceRegistration) return deviceRegistration
    deviceRegistration = (async () => {
      try {
        const res = await fetchImpl(`${host}${DEVICE_KEYS_PATH}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${authToken}`,
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT,
          },
          body: JSON.stringify({ publicKey: device.publicKey, client: 'cli' }),
          signal: AbortSignal.timeout(15_000),
        })
        const text = await res.text()
        const json: Record<string, unknown> | null = text ? JSON.parse(text) as Record<string, unknown> : null
        if (res.ok && json?.keyId) {
          deviceKeyId = String(json.keyId)
          device.registrations[scope] = deviceKeyId
          saveDeviceRecord(dir, device)
          return deviceKeyId
        }
        return ''
      } catch {
        return ''
      }
    })()
    return deviceRegistration
  }

  async function call(pathname: string, { method = 'GET', body = null, extra = {}, timeoutMs = 120_000 }: CallOptions = {}): Promise<CallResult> {
    const bodyText = body == null ? null : typeof body === 'string' ? body : JSON.stringify(body)
    const keyId = await registerDevice()
    const headers: Record<string, string> = {
      Authorization: `Bearer ${authToken}`,
      'User-Agent': USER_AGENT,
      'x-freebuff-client-version': CLIENT_VERSION,
      'x-freebuff-catalog-protocol': '1',
      'x-freebuff-client': 'cli',
      ...(fetchId ? { 'x-freebuff-catalog-fetch': fetchId } : {}),
      ...deviceSignatureHeaders({ privateKeyBase64: device.privateKey, keyId, method, pathname, bodyText, fetchId }),
      ...extra,
    }
    if (bodyText != null) headers['Content-Type'] = 'application/json'

    const res = await fetchImpl(`${host}${pathname}`, {
      method,
      headers,
      body: bodyText ?? undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
    const text = await res.text()
    let json: Record<string, unknown> | null = null
    try { json = text ? JSON.parse(text) as Record<string, unknown> : null } catch { /* non-JSON */ }
    if (!res.ok) throw errorFrom(res, json, text)
    return { status: res.status, ok: res.ok, json, text, headers: res.headers }
  }

  async function snapshot({ force = false } = {}): Promise<CatalogSnapshot> {
    if (!force && cachedSnapshot && Date.now() - cachedAt < cacheTtlMs(cachedSnapshot.refreshAt)) return cachedSnapshot
    const fresh = await fetchSnapshot()
    cachedSnapshot = fresh
    cachedAt = Date.now()
    return fresh
  }

  async function fetchSnapshot(): Promise<CatalogSnapshot> {
    const catalog = await call(CATALOG_PATH)
    fetchId = typeof catalog.json?.fetchId === 'string' ? catalog.json.fetchId : fetchId
    const session = await call(SESSION_PATH, {
      extra: { 'x-freebuff-include-unused-rate-limits': '1' },
    }).catch(() => null)

    const freebucks = ((session?.json?.freebucks ?? {}) || {}) as Record<string, unknown>
    const prices = (freebucks.prices ?? {}) as Record<string, number>
    const refreshAt = typeof catalog.json?.refreshAt === 'number' ? catalog.json.refreshAt : null
    const seen = new Set<string>()
    const rows = Array.isArray(catalog.json?.rows) ? catalog.json.rows as Array<Record<string, unknown>> : []
    const models: FreebuffModel[] = rows
      .filter((row) => row && typeof row.key === 'string' && typeof row.handle === 'string')
      .filter((row) => row.access !== 'locked')
      .filter((row) => !(typeof row.opensAt === 'number' && row.opensAt > Date.now()))
      .map((row) => {
        const key = row.key as string
        const handle = row.handle as string
        const name = String(row.displayName || row.name || key)
        let id = slug(name) || slug(key)
        if (seen.has(id)) id = `${id}-${key.replace(/^m-/, '')}`
        seen.add(id)
        const placement = (row.placement ?? {}) as Record<string, unknown>
        const efforts = Array.isArray(row.efforts) ? (row.efforts as unknown[]).map(String) : undefined
        const defaultEffort = typeof row.defaultEffort === 'string' ? row.defaultEffort : undefined
        const reasoningEffort = typeof row.reasoningEffort === 'string' ? row.reasoningEffort : undefined
        return {
          id,
          key,
          handle,
          name,
          price: typeof prices[key] === 'number' ? prices[key] : null,
          access: typeof row.access === 'string' ? row.access : 'open',
          locked: row.access === 'locked',
          contextWindow: typeof row.contextWindow === 'number' ? row.contextWindow : 200_000,
          multimodal: !!row.multimodal,
          section: typeof placement.section === 'string' ? placement.section : '',
          ...(efforts && efforts.length ? { efforts } : {}),
          ...(defaultEffort ? { defaultEffort } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
          ...(placement.recommended === true ? { recommended: true } : {}),
          ...(row.premium === true ? { premium: true } : {}),
          dataUse: typeof row.dataUse === 'string' ? row.dataUse : undefined,
          tagline: typeof row.tagline === 'string' ? row.tagline : undefined,
        }
      })

    return {
      models,
      fetchId,
      refreshAt,
      balance: typeof freebucks.balance === 'number' ? freebucks.balance : 0,
      daily: freebucks.daily ?? null,
      status: typeof session?.json?.status === 'string' ? session.json.status : 'none',
      lockedModelIds: Array.isArray(freebucks.planRequiredModelIds)
        ? freebucks.planRequiredModelIds as string[]
        : [],
      ...(typeof catalog.json?.recommendedKey === 'string' ? { recommendedKey: catalog.json.recommendedKey } : {}),
    }
  }

  function cacheTtlMs(refreshAt: number | null): number {
    if (typeof refreshAt !== 'number' || !Number.isFinite(refreshAt)) return 5 * 60_000
    return Math.min(Math.max(refreshAt - Date.now(), 30_000), 30 * 60_000)
  }

  function modelFrom(requestedModel: string | null | undefined, models: FreebuffModel[]): FreebuffModel | null {
    const requested = stripProviderPrefix(requestedModel)
    if (!requested) return models[0] || null
    const normalized = normalizeName(requested)
    return (
      models.find((model) => model.key === requested) ||
      models.find((model) => model.handle === requested) ||
      models.find((model) => model.id === requested) ||
      models.find((model) => normalizeName(model.name) === normalized) ||
      models.find((model) => normalizeName(model.id) === normalized) ||
      null
    )
  }

  return {
    account: { id: credential.id || '', email: credential.email || '', name: credential.name || '' },
    call,
    snapshot,
    modelFrom,
    get fetchId() { return fetchId },
  }
}
