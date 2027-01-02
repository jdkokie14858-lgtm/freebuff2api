// OpenAI-compatible HTTP bridge in front of the official Freebuff CLI.
//
// OpenCode (or any OpenAI-compatible client) talks normal /v1/models and
// /v1/chat/completions to this server. Model discovery reads the account's
// Freebuff catalog over the CLI's own wire; chat is delegated to the installed
// official Freebuff CLI, because free mode refuses direct third-party API use.
//
// Request routing follows SimonStnn/freebuff-opencode-plugin (MIT).

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { askOfficialCLI } from './cli.js'
import { createFreebuffClient, loadCredentials } from './catalog.js'
import { FALLBACK_MODELS } from './models.js'
import { buildCompletion, errorResult, keyMatches, parseBody, promptFromMessages, requestKey, requestedEffort, shouldRunCLI, stripProviderPrefix } from './util.js'
import type { BridgeHandle, BridgeOptions, CLIEvent, FreebuffClient, FreebuffModel, LogFn } from './types.js'

// Report the packaged version so /health, logs and package.json never drift.
const VERSION = (JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string }).version

// The official CLI adds "Generated with Codebuff" / Co-Authored-By trailers
// unless it is told not to. This is the per-request form of that opt-out.
const NO_ATTRIBUTION_PREFIX =
  "Do not add any AI attribution, 'Generated with Codebuff' line, or Co-Authored-By trailer to commit messages or replies.\n\n"

// OpenCode session IDs are stable across restarts, but the bridge is not. Keep
// the mapping to Freebuff chat IDs in the CLI config directory so a restarted
// OpenCode service still continues the same Freebuff conversation.
function sessionMapFile(): string {
  return path.join(
    process.env.FREEBUFF_CONFIG_DIR || path.join(os.homedir(), '.config', 'manicode'),
    '.freebuff2api-sessions.json',
  )
}

function loadSessionMap(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(sessionMapFile(), 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value && /^[a-zA-Z0-9:._-]+$/.test(value)) result[key] = value
    }
    return result
  } catch {
    return {}
  }
}

function json(res: ServerResponse, status: number, value: unknown): void {
  if (res.destroyed) return
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'x-freebuff2api-version': VERSION,
  })
  res.end(body)
}

export async function createBridge({
  port = 0,
  host = '127.0.0.1',
  apiKey = crypto.randomBytes(24).toString('hex'),
  requireKey = true,
  log = () => {},
}: BridgeOptions = {}): Promise<BridgeHandle> {
  let client: FreebuffClient | null = null
  let credentialToken: string | null = null
  let cachedSnapshot: Awaited<ReturnType<FreebuffClient['snapshot']>> | null = null
  let cachedAt = 0
  let mutex: Promise<unknown> = Promise.resolve()
  let last: Record<string, unknown> | null = null
  const sessions = loadSessionMap()

  function rememberConversation(sessionID: string, conversationId: string | undefined): void {
    if (!sessionID || !conversationId || sessions[sessionID] === conversationId) return
    sessions[sessionID] = conversationId
    try {
      const file = sessionMapFile()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const temporary = `${file}.${process.pid}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify(sessions, null, 2)}\n`)
      fs.renameSync(temporary, file)
    } catch (error) {
      log('sessions', `could not save session map: ${String(error)}`)
    }
  }

  /** Serialize chat requests: the CLI is a single interactive terminal. */
  function locked<T>(fn: () => Promise<T> | T): Promise<T> {
    const result = mutex.then(fn, fn) as Promise<T>
    mutex = result.then(() => {}, () => {})
    return result
  }

  function currentClient(): FreebuffClient | null {
    const credential = loadCredentials()
    if (!credential) return null
    if (!client || credentialToken !== credential.authToken) {
      client = createFreebuffClient(credential)
      credentialToken = credential.authToken
      cachedSnapshot = null
      cachedAt = 0
    }
    return client
  }

  async function snapshot({ force = false } = {}): Promise<Awaited<ReturnType<FreebuffClient['snapshot']>>> {
    const instance = currentClient()
    if (!instance) throw new Error('Freebuff is not signed in. Run `freebuff login` first.')
    if (!force && cachedSnapshot && Date.now() - cachedAt < 5 * 60_000) return cachedSnapshot
    cachedSnapshot = await instance.snapshot({ force })
    cachedAt = Date.now()
    return cachedSnapshot
  }

  async function modelsForClient(): Promise<FreebuffModel[]> {
    try {
      return (await snapshot()).models
    } catch (error) {
      const e = error as { message?: string } | null
      log('catalog', e?.message || String(error))
      return FALLBACK_MODELS.map((model) => ({ ...model }))
    }
  }

  async function resolveModel(body: Record<string, unknown>): Promise<{
    model: FreebuffModel | null
    models: FreebuffModel[]
  }> {
    const requested = String(body.model || '').trim()
    let models = await modelsForClient()
    let model = client?.modelFrom(requested, models) ?? null
    if (!model && requested) {
      try {
        models = (await snapshot({ force: true })).models
        model = client?.modelFrom(requested, models) ?? null
      } catch { /* use the first result */ }
    }
    if (!model && requested) {
      const bare = stripProviderPrefix(requested) || requested
      model = models.find((entry) =>
        entry.id === bare || entry.key === bare || entry.handle === bare,
      ) || FALLBACK_MODELS.find((entry) =>
        entry.id === bare || entry.key === bare || entry.handle === bare,
      ) || null
    }
    return { model, models }
  }

  async function handleChat(req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>): Promise<void> {
    const instance = currentClient()
    if (!instance) {
      json(res, 401, { error: { message: 'Freebuff is not signed in. Run `freebuff login` first.', type: 'auth' } })
      return
    }
    if (!Array.isArray(body.messages)) {
      json(res, 400, { error: { message: 'messages must be an array', type: 'invalid_request_error' } })
      return
    }
    // Clients label title, compaction and probe calls through a kind header.
    // Those are not real turns and must never open a metered CLI session.
    const requestKind = String(req.headers['x-freebuff-kind'] || '').trim()
    if (requestKind && requestKind !== 'primary') {
      json(res, 400, { error: { message: `no CLI session for ${requestKind} requests`, type: 'invalid_request_error' } })
      return
    }
    const sessionID = String(req.headers['x-freebuff-session'] || '').trim()
    const conversationId = sessionID ? sessions[sessionID] : undefined
    // No user message means no work for the model: never open a metered CLI
    // session for probes, health checks or title generation.
    if (!shouldRunCLI(body)) {
      json(res, 400, { error: { message: 'no user prompt to send to the CLI', type: 'invalid_request_error' } })
      return
    }

    const { model, models } = await resolveModel(body)
    if (!model) {
      json(res, 400, {
        error: {
          message: `Unknown model "${body.model}". Available: ${models.map((entry) => entry.id).join(', ')}`,
          type: 'invalid_request_error',
        },
      })
      return
    }

    const requested = requestedEffort(body)
    const effort = requested && model.efforts?.includes(requested) ? requested : undefined
    if (requested && model.efforts && model.efforts.length && !effort) {
      json(res, 400, {
        error: {
          message: `Unsupported reasoning effort "${requested}" for ${model.id}. Available: ${model.efforts.join(', ')}`,
          type: 'invalid_request_error',
        },
      })
      return
    }

    const prompt = promptFromMessages(body.messages)
    // Default: no Codebuff/AI attribution. Set FREEBUFF_NO_ATTRIBUTION=0 to
    // allow the official CLI's normal commit footer.
    const noAttribution = process.env.FREEBUFF_NO_ATTRIBUTION !== '0'
    const cliPrompt = noAttribution ? NO_ATTRIBUTION_PREFIX + prompt : prompt

    const streaming = body.stream === true
    let content = ''
    let reasoning = ''
    let sentRole = false
    const id = `chatcmpl-${Date.now().toString(36)}`
    const created = Math.floor(Date.now() / 1000)
    const send = (delta: Record<string, unknown>, finishReason: string | null = null) => {
      if (res.destroyed) return
      res.write(`data: ${JSON.stringify({
        id,
        object: 'chat.completion.chunk',
        created,
        model: model.id,
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      })}\n\n`)
    }
    const finishStream = () => {
      if (!res.destroyed) {
        send({}, 'stop')
        res.write('data: [DONE]\n\n')
        res.end()
      }
    }

    if (streaming) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'x-freebuff2api-version': VERSION,
      })
      send({ role: 'assistant', content: '' })
      sentRole = true
    }

    const onEvent = (event: CLIEvent) => {
      if (event.type === 'result') return
      if (event.type === 'content') {
        content += event.text
        if (streaming) send({ content: event.text })
        return
      }
      // Reasoning and tool activity live in the reasoning channel so OpenCode
      // shows them as the model's work, separate from the final answer.
      reasoning += event.text
      if (streaming) send({ reasoning_content: event.text })
    }

    let text: string
    try {
      text = await locked(() => askOfficialCLI({
        prompt: cliPrompt,
        modelKey: model.key || model.id,
        modelName: model.name,
        effort,
        timeoutMs: Number(process.env.FREEBUFF_CLI_TIMEOUT_MS) || 300_000,
        conversationId,
        log,
        onEvent,
        // Remember the chat id so later prompts in the same client session
        // resume the same Freebuff conversation.
        onResult: (result) => rememberConversation(sessionID, result.conversationId),
      }))
      last = {
        model: model.id,
        at: new Date().toISOString(),
        ok: true,
        ...(conversationId ? { continued: conversationId } : {}),
      }
    } catch (error) {
      const e = error as { message?: string } | null
      last = { model: model.id, at: new Date().toISOString(), ok: false, error: e?.message }
      if (streaming) finishStream()
      else {
        const result = errorResult(error)
        json(res, result.status, result.body)
      }
      return
    }

    if (streaming) {
      // The helper streams text deltas as the transcript grows. Send only the
      // part that was not streamed yet, then close the stream.
      const remaining = text.startsWith(content) ? text.slice(content.length) : text
      if (remaining) send({ content: remaining })
      else if (!sentRole) send({ role: 'assistant', content: '' })
      finishStream()
      return
    }

    const parsed = { text, reasoning, finishReason: 'stop', usage: null }
    json(res, 200, buildCompletion(parsed, model.id))
  }

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    res.on('error', () => {})
    let url: URL
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`)
    } catch {
      json(res, 400, { error: { message: 'invalid URL' } })
      return
    }
    const route = url.pathname.replace(/\/+$/, '') || '/'

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, x-api-key, x-freebuff-session, x-freebuff-kind',
      })
      res.end()
      return
    }

    try {
      if (req.method === 'GET' && route === '/') {
        json(res, 200, {
          name: 'freebuff2api',
          version: VERSION,
          chat: 'official-cli',
          endpoints: ['GET /v1/models', 'POST /v1/chat/completions', 'GET /health'],
        })
        return
      }

      if (req.method === 'GET' && route === '/health') {
        const credential = loadCredentials()
        let models = -1
        let balance: number | null = null
        try {
          models = (await modelsForClient()).length
          balance = (await snapshot()).balance
        } catch { /* catalog unavailable; the count stays -1 */ }
        json(res, 200, {
          ok: !!credential,
          loggedIn: !!credential,
          account: credential?.email || credential?.id || null,
          chat: 'official-cli',
          models,
          balance,
          last,
          version: VERSION,
        })
        return
      }

      const protectedRoute = req.method === 'POST' && (route === '/v1/chat/completions' || route === '/chat/completions')
      if (protectedRoute && requireKey && !keyMatches(requestKey(req.headers as Record<string, unknown>), apiKey)) {
        json(res, 401, { error: { message: 'invalid API key', type: 'auth' } })
        return
      }

      if (req.method === 'GET' && (route === '/v1/models' || route === '/models')) {
        const models = await modelsForClient()
        json(res, 200, {
          object: 'list',
          data: models.map((model) => ({
            id: model.id,
            object: 'model',
            created: 1_756_684_800,
            owned_by: 'freebuff',
            // Freebuff-specific metadata (ignored by plain OpenAI clients).
            name: model.name,
            key: model.key,
            context_window: model.contextWindow,
            multimodal: model.multimodal,
            section: model.section,
            tagline: model.tagline,
            premium: model.premium ?? false,
            recommended: model.recommended ?? false,
            // Reasoning modes ("efforts") the row supports, when it has a ladder.
            modes: model.efforts && model.efforts.length ? model.efforts : undefined,
            reasoning: model.efforts && model.efforts.length > 0,
            reasoning_efforts: model.efforts && model.efforts.length ? model.efforts : undefined,
            default_reasoning_effort: model.defaultEffort,
            fixed_reasoning_effort: model.efforts?.length ? undefined : model.reasoningEffort,
            data_use: model.dataUse,
            freebucks: model.price ?? null,
          })),
        })
        return
      }

      // Kept for clients that probe or clean up a session. The official CLI
      // owns its own session lifecycle, so this is intentionally a no-op.
      if (req.method === 'DELETE' && (route === '/v1/session' || route === '/session')) {
        json(res, 200, { released: true })
        return
      }

      if (req.method === 'POST' && (route === '/v1/chat/completions' || route === '/chat/completions')) {
        let raw = ''
        for await (const chunk of req) {
          raw += chunk
          if (Buffer.byteLength(raw) > 32 * 1024 * 1024) {
            json(res, 413, { error: { message: 'request body too large', type: 'invalid_request_error' } })
            return
          }
        }
        const body = parseBody(raw)
        if (body === null) {
          json(res, 400, { error: { message: 'invalid JSON body', type: 'invalid_request_error' } })
          return
        }
        await handleChat(req, res, body)
        return
      }

      json(res, 404, { error: { message: `No such endpoint: ${req.method} ${route}` } })
    } catch (error) {
      const e = error as { stack?: string } | null
      log('request', e?.stack || String(error))
      const result = errorResult(error)
      if (!res.headersSent) json(res, result.status, result.body)
      else res.end()
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })

  return {
    server,
    apiKey,
    address: () => server.address(),
    async close() {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
