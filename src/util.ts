// Small pure helpers shared by the bridge and the catalog client.
// No dependencies: this file must stay safe to test and import anywhere.
//
// Parts of the prompt handling follow SimonStnn/freebuff-opencode-plugin (MIT).

import type { ChatMessage, ContentPart, MessageContent, ParsedResult } from './types.js'

export function slug(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u00b7\u2022]/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
}

export function normalizeName(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\u00b7\u2022]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/**
 * Strip a leading OpenCode provider prefix such as `freebuff/` from a model
 * name. OpenCode may forward either the bare model id or the provider-qualified
 * form when a custom provider is configured.
 */
export function stripProviderPrefix(value: unknown): string {
  const text = String(value ?? '').trim()
  return text.replace(/^(?:freebuff|freebuff2api)[/:]/i, '').trim()
}

/**
 * Extract a requested reasoning effort from an OpenAI-compatible request body.
 * OpenCode sends `reasoning_effort` for custom providers; other clients use
 * `reasoningEffort` or `reasoning: { effort }`.
 */
export function requestedEffort(body: Record<string, unknown>): string {
  const candidates: unknown[] = [
    body.reasoning_effort,
    body.reasoningEffort,
    body.effort,
  ]
  if (body.reasoning && typeof body.reasoning === 'object' && !Array.isArray(body.reasoning)) {
    candidates.push((body.reasoning as Record<string, unknown>).effort)
  } else if (typeof body.reasoning === 'string') {
    candidates.push(body.reasoning)
  }
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim().toLowerCase()
  }
  return ''
}

export function contentToText(content: MessageContent | unknown): string {
  if (typeof content === 'string') return content
  if (content == null) return ''
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object') {
          const item = part as ContentPart
          if (item.type === 'text' && typeof item.text === 'string') return item.text
          if (typeof item.text === 'string') return item.text
        }
        return ''
      })
      .join('')
  }
  return String(content)
}

/**
 * Turn OpenAI-style messages into one small, single-line prompt for the CLI.
 *
 * The official CLI keeps its own conversation (keyed by its working directory)
 * and has its own system prompt and tool runtime. Forwarding a client's whole
 * transcript duplicates context, makes prompts huge, and can fill the PTY input
 * buffer before the CLI is ready to read. Only the latest user message is sent.
 */
export function promptFromMessages(messages: unknown): string {
  const input: ChatMessage[] = Array.isArray(messages) ? (messages as ChatMessage[]) : []
  const candidates = input.filter(
    (message) => message && typeof message === 'object' && message.role !== 'system' && message.role !== 'developer',
  )
  const latestUser = [...candidates].reverse().find((message) => message.role === 'user')
  const chosen = latestUser || [...candidates].reverse().find((message) => contentToText(message.content))
  if (!chosen) return ''
  return contentToText(chosen.content).replace(/\s+/g, ' ').trim().slice(0, 16_000)
}

/**
 * Guard the expensive part of the bridge: launching the official CLI creates a
 * metered Freebuff session. Model listing, health checks, title generation and
 * probe requests must never reach that point.
 */
export function shouldRunCLI(body: Record<string, unknown>): boolean {
  if (!Array.isArray(body.messages)) return false
  const messages = body.messages as ChatMessage[]
  const hasUserText = messages.some(
    (message) => message?.role === 'user' && contentToText(message.content).trim().length > 0,
  )
  return hasUserText && promptFromMessages(messages).length > 0
}

/**
 * Constant-time-ish API key comparison. When no key is configured every
 * request is accepted; otherwise the presented key must match exactly.
 */
export function keyMatches(presented: string, expected: string): boolean {
  if (!expected) return true
  if (!presented) return false
  if (presented.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) {
    diff |= presented.charCodeAt(i) ^ expected.charCodeAt(i)
  }
  return diff === 0
}

export function requestKey(headers: Record<string, unknown>): string {
  const auth = String(headers.authorization || '')
  const bearer = auth.replace(/^Bearer\s+/i, '')
  const alt = headers['x-api-key']
  return bearer || (typeof alt === 'string' ? alt : '') || ''
}

export function parseBody(raw: string): Record<string, unknown> | null {
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

/** Build a non-streaming OpenAI chat completion from a final answer. */
export function buildCompletion(
  parsed: Pick<ParsedResult, 'text' | 'reasoning' | 'finishReason' | 'usage'>,
  model: string,
): Record<string, unknown> {
  const message: Record<string, unknown> = {
    role: 'assistant',
    content: parsed.text,
  }
  if (parsed.reasoning) message.reasoning_content = parsed.reasoning
  const completion: Record<string, unknown> = {
    id: `chatcmpl-${Date.now().toString(36)}`,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: parsed.finishReason }],
  }
  if (parsed.usage) completion.usage = parsed.usage
  return completion
}

/** Map an internal error to an HTTP status and an OpenAI-style error body. */
export function errorResult(error: unknown): { status: number; body: Record<string, unknown> } {
  const e = error as { status?: number; message?: string; code?: string } | null
  const status = e?.status && e.status >= 400 && e.status <= 599 ? e.status : 502
  return {
    status,
    body: {
      error: {
        message: e?.message || 'freebuff2api error',
        type: 'upstream_error',
        code: e?.code || null,
      },
    },
  }
}
