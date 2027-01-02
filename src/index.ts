#!/usr/bin/env node
// Container entrypoint.
//
// 1. Resolves the API key: FREEBUFF_API_KEY, or the key persisted on the
//    /data volume, or a fresh random one that is then persisted.
// 2. Starts the OpenAI-compatible bridge that forwards prompts into the
//    official Freebuff CLI installed in this image.
// 3. Writes the OpenCode provider config and connection instructions to the
//    data volume, so the key and config appear next to docker-compose.yml.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createBridge } from './bridge.js'
import { configDir, createFreebuffClient, loadCredentials } from './catalog.js'
import { FALLBACK_MODELS } from './models.js'
import { writeOpenCodeFiles } from './opencode.js'
import type { FreebuffModel } from './types.js'

const VERSION = (JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string }).version

const port = Number(process.env.PORT || 8080)
const host = process.env.HOST || '0.0.0.0'
const dataDir = process.env.FREEBUFF_DATA_DIR || '/data'
const outputDir = process.env.FREEBUFF_OUTPUT_DIR || path.join(dataDir, 'opencode')
const publicBaseUrl = process.env.FREEBUFF_PUBLIC_BASE_URL || `http://127.0.0.1:${port}/v1`

function log(kind: string, message: string): void {
  console.error(`[${kind}] ${message}`)
}

/** Resolve the API key: env > persisted file > freshly generated (persisted). */
function resolveApiKey(): { apiKey: string; generated: boolean } {
  const fromEnv = process.env.FREEBUFF_API_KEY?.trim()
  if (fromEnv) return { apiKey: fromEnv, generated: false }
  const keyFile = process.env.FREEBUFF_API_KEY_FILE || path.join(dataDir, 'bridge-api-key')
  try {
    const persisted = fs.readFileSync(keyFile, 'utf8').trim()
    if (persisted) return { apiKey: persisted, generated: false }
  } catch { /* first start */ }
  const generated = crypto.randomBytes(24).toString('hex')
  try {
    fs.mkdirSync(path.dirname(keyFile), { recursive: true })
    fs.writeFileSync(keyFile, `${generated}\n`, { mode: 0o600 })
  } catch (error) {
    log('key', `could not persist the API key to ${keyFile}: ${String(error)}`)
  }
  return { apiKey: generated, generated: true }
}

async function main(): Promise<void> {
  console.log(`freebuff2api ${VERSION}`)
  console.log(`Freebuff CLI config dir: ${configDir()}`)

  const credential = loadCredentials()
  if (credential) {
    console.log(`Signed in as ${credential.email || credential.id || 'unknown account'} (source: ${credential.source})`)
  } else {
    console.warn('')
    console.warn('WARNING: no Freebuff credentials found. The API will start, but chat')
    console.warn('requests fail until the account is connected. Options:')
    console.warn('  1. Set FREEBUFF_AUTH_TOKEN in the environment (the authToken from')
    console.warn('     ~/.config/manicode/credentials.json on a signed-in machine).')
    console.warn('  2. Mount a signed-in config dir over /data/freebuff-config.')
    console.warn('  3. Run: docker compose run --rm freebuff2api freebuff login')
    console.warn('')
  }

  const { apiKey, generated } = resolveApiKey()
  console.log(`API key: ${apiKey}${generated ? ' (generated, stored on the data volume)' : ''}`)

  const bridge = await createBridge({ port, host, apiKey, log })
  const address = bridge.address()
  const boundPort = typeof address === 'object' && address ? address.port : port
  console.log(`freebuff2api listening on http://${host}:${boundPort}/v1`)
  console.log(`Endpoint for OpenCode: ${publicBaseUrl}`)

  // Best effort: fetch the live catalog at startup and refresh periodically so
  // the generated OpenCode model list follows login/catalog changes; fall back
  // to the bundled snapshot while offline.
  let lastWritten = ''
  async function refreshOpenCodeConfig(initial: boolean): Promise<void> {
    let models: FreebuffModel[] = FALLBACK_MODELS
    let recommendedKey: string | undefined
    try {
      const current = loadCredentials()
      if (current) {
        const client = createFreebuffClient(current)
        const snapshot = await client.snapshot()
        models = snapshot.models
        recommendedKey = snapshot.recommendedKey
        if (initial) console.log(`Catalog loaded: ${models.length} models`)
      }
    } catch (error) {
      if (!initial) return
      log('catalog', `using the bundled snapshot (${FALLBACK_MODELS.length} models): ${String((error as Error).message).slice(0, 200)}`)
    }
    const signature = JSON.stringify({ baseUrl: publicBaseUrl, apiKey, recommendedKey, models })
    if (signature === lastWritten) return
    const written = writeOpenCodeFiles(outputDir, { baseUrl: publicBaseUrl, apiKey, models, recommendedKey })
    if (written) {
      lastWritten = signature
      console.log(`OpenCode config written: ${written.configPath}`)
      if (initial) console.log(`Connection guide written: ${written.instructionsPath}`)
    } else {
      log('opencode', `could not write to ${outputDir}; set FREEBUFF_OUTPUT_DIR to a writable path`)
    }
  }

  await refreshOpenCodeConfig(true)
  const refreshTimer = setInterval(() => {
    void refreshOpenCodeConfig(false)
  }, 5 * 60_000)
  refreshTimer.unref()

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, async () => {
      clearInterval(refreshTimer)
      await bridge.close()
      process.exit(0)
    })
  }
}

main().catch((error) => {
  log('fatal', String((error as Error).stack || error))
  process.exit(1)
})
