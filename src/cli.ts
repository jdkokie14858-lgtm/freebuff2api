// Runs the installed official Freebuff CLI and returns its answer.
//
// Freebuff free mode explicitly refuses third-party API clients, so all chat
// traffic goes through the real CLI terminal UI. The helper (a small Python
// PTY driver) types the prompt into the CLI and reads the CLI's own local chat
// transcript instead of scraping terminal escape codes. The PTY driver is
// adapted from SimonStnn/freebuff-opencode-plugin (MIT).

import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { CLIEvent, LogFn } from './types.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// Override with FREEBUFF_CLI_HELPER for tests (test/stubs/fake-helper.py).
const HELPER = process.env.FREEBUFF_CLI_HELPER || path.resolve(HERE, '..', 'scripts', 'freebuff-cli.py')

// The official CLI indexes its working directory on every launch. Use this
// small workspace instead of the caller's cwd: chat is text-only, and a large
// cwd can make the CLI take minutes to become ready.
export const DEFAULT_CLI_CWD = path.resolve(HERE, '..', 'workspace')

type CLIResult = Extract<CLIEvent, { type: 'result' }>

interface AskOptions {
  prompt?: string
  modelKey?: string
  /** Catalog display name shown in the CLI footer once the pick has applied. */
  modelName?: string
  /** Reasoning effort to persist for this turn; must be in the model's ladder. */
  effort?: string
  cwd?: string
  timeoutMs?: number
  /** Resume an earlier Freebuff chat instead of creating a new one. */
  conversationId?: string
  log?: LogFn
  onEvent?: (event: CLIEvent) => void
  onResult?: (result: CLIResult) => void
}

export function askOfficialCLI({
  prompt,
  modelKey,
  modelName,
  effort,
  cwd = process.env.FREEBUFF_CLI_CWD || DEFAULT_CLI_CWD,
  timeoutMs = 300_000,
  conversationId,
  log = () => {},
  onEvent = () => {},
  onResult = () => {},
}: AskOptions = {}): Promise<string> {
  if (!prompt || !modelKey) return Promise.reject(new Error('prompt and modelKey are required'))

  const args = [
    HELPER,
    `--prompt=${prompt}`,
    `--model-key=${modelKey}`,
    `--cwd=${cwd}`,
    `--timeout=${Math.max(10_000, timeoutMs)}`,
  ]
  if (modelName) args.push(`--model-name=${modelName}`)
  if (effort) args.push(`--effort=${effort}`)
  if (conversationId) args.push('--continue', conversationId)

  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FREEBUFF_PYTHON || 'python3', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: process.env,
    })
    let pending = ''
    let stderr = ''
    let result: CLIResult | null = null
    let settled = false

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      reject(error)
    }

    const handleLine = (line: string) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let event: CLIEvent
      try {
        event = JSON.parse(trimmed) as CLIEvent
      } catch {
        log('cli', `invalid helper output: ${trimmed.slice(0, 500)}`)
        return
      }
      if (event.type === 'result') result = event
      else onEvent(event)
    }

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      pending += chunk
      let newline = pending.indexOf('\n')
      while (newline !== -1) {
        handleLine(pending.slice(0, newline))
        pending = pending.slice(newline + 1)
        newline = pending.indexOf('\n')
      }
    })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })

    child.on('error', (error: Error) => {
      fail(new Error(`could not start Freebuff CLI helper: ${error.message}`))
    })

    child.on('close', () => {
      handleLine(pending)
      pending = ''
      if (settled) return
      if (!result) {
        log('cli', stderr.trim() || 'CLI helper returned no output')
        return fail(new Error('Freebuff CLI helper returned no output'))
      }
      if (!result.ok || !result.text) {
        return fail(new Error(result.error || 'Freebuff CLI returned no answer'))
      }
      settled = true
      onResult(result)
      resolve(result.text)
    })
  })
}
