// Shared types for the bridge, the Freebuff catalog client and the CLI runner.

export type LogFn = (kind: string, message: string) => void

/** One row of the Freebuff model catalog (the official CLI's own wire). */
export interface FreebuffModel {
  /** Slug of the display name; what OpenCode clients address, e.g. `deepseek-v4-1-flash`. */
  id: string
  /** Stable, opaque catalog key; what gets persisted in the CLI settings. */
  key: string
  /** Per-account, signed handle minted by the catalog (`fbm1.*`). */
  handle?: string
  name: string
  /** Freebucks price for one request; null when the row has no fixed price. */
  price?: number | null
  access?: string
  locked?: boolean
  contextWindow: number
  multimodal: boolean
  /** Picker section id from the catalog (`powerful`, `optimized`, `standard`, ...). */
  section: string
  /** Reasoning effort ladder, ascending; absent when the row has no picker. */
  efforts?: string[]
  /** Default effort advertised for a row with an effort ladder. */
  defaultEffort?: string
  /** Fixed reasoning effort for rows that do not expose a picker ladder. */
  reasoningEffort?: string
  /** True when the catalog recommends this row as its default. */
  recommended?: boolean
  /** True for rows that consume more quota than standard rows. */
  premium?: boolean
  /** Whether the upstream trains on prompts sent to this row. */
  dataUse?: string
  tagline?: string
}

export interface Credential {
  authToken: string
  id?: string
  email?: string
  name?: string
  source?: string
}

export interface CatalogSnapshot {
  models: FreebuffModel[]
  fetchId: string
  /** Next refetch time (ms epoch) advertised by the catalog, if any. */
  refreshAt: number | null
  balance: number
  daily: unknown
  status: string
  lockedModelIds: string[]
  /** Catalog key recommended by the upstream picker, when provided. */
  recommendedKey?: string
}

export interface FreebuffClient {
  account: { id: string; email: string; name: string }
  call: (pathname: string, options?: CallOptions) => Promise<CallResult>
  snapshot: (options?: { force?: boolean }) => Promise<CatalogSnapshot>
  modelFrom: (requested: string | null | undefined, models: FreebuffModel[]) => FreebuffModel | null
  readonly fetchId: string
}

export interface CallOptions {
  method?: string
  body?: unknown
  extra?: Record<string, string>
  timeoutMs?: number
}

export interface CallResult {
  status: number
  ok: boolean
  json: Record<string, unknown> | null
  text: string
  headers: Headers
}

export interface ContentPart {
  type?: string
  text?: string
}

export type MessageContent = string | Array<string | ContentPart | null | undefined> | null | undefined

export interface ChatMessage {
  role?: string
  content?: MessageContent
}

export interface ParsedResult {
  text: string
  reasoning: string
  finishReason: string
  usage: Record<string, unknown> | null
}

/** Progressive updates read from the official CLI's own chat transcript. */
export type CLIEvent =
  | { type: 'reasoning' | 'content' | 'activity'; text: string }
  | {
      type: 'result'
      ok: boolean
      text: string
      error: string
      /** The CLI's chat directory name, usable with `freebuff --continue <id>`. */
      conversationId?: string
      exitCode?: number | null
    }

export interface BridgeOptions {
  port?: number
  host?: string
  apiKey?: string
  /** When false, requests without an API key are accepted (not recommended). */
  requireKey?: boolean
  log?: LogFn
}

export interface BridgeHandle {
  server: import('node:http').Server
  apiKey: string
  address: () => import('node:net').AddressInfo | string | null
  close: () => Promise<void>
}
