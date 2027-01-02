// Generates the OpenCode provider config and the API key file, so a fresh
// container is one copy-paste away from a working OpenCode setup. Written to
// the /data volume next to the compose file, like the reference
// opencode-free-models-docker-compose-one-click setup generates its config.

import fs from 'node:fs'
import path from 'node:path'
import type { FreebuffModel } from './types.js'

export interface OpenCodeConfigInput {
  baseUrl: string
  apiKey: string
  models: FreebuffModel[]
  /** Catalog key recommended by the catalog, used to pick the default model. */
  recommendedKey?: string
}

function modelReasoningCapability(model: FreebuffModel): Record<string, unknown> {
  const efforts = Array.isArray(model.efforts)
    ? model.efforts.filter((effort): effort is string => typeof effort === 'string' && effort.length > 0)
    : []
  if (efforts.length) return { supported: true, effort: efforts }
  if (model.reasoningEffort || model.defaultEffort) return { supported: true }
  return { supported: false }
}

/**
 * An OpenCode V2 custom provider entry for an OpenAI-compatible endpoint.
 * See https://opencode.ai/docs/providers/ ("Custom providers") and
 * https://opencode.ai/docs/models/ for capabilities and reasoning variants.
 */
export function buildOpenCodeConfig({
  baseUrl,
  apiKey,
  models,
  recommendedKey,
}: OpenCodeConfigInput): Record<string, unknown> {
  const entries: Record<string, unknown> = {}
  for (const model of models) {
    entries[model.id] = {
      name: model.name,
      modelID: model.id,
      capabilities: {
        // The bridge returns final text and reasoning, not OpenAI tool_calls.
        tools: false,
        // The bridge forwards text prompts only, so do not advertise images.
        input: ['text'],
        output: ['text'],
        reasoning: modelReasoningCapability(model),
      },
      compatibility: {
        reasoningField: 'reasoning_content',
        requireReasoning: false,
      },
      ...(model.contextWindow ? { limit: { context: model.contextWindow } } : {}),
    }
  }

  const recommended = models.find((model) => recommendedKey && model.key === recommendedKey)
    || models.find((model) => model.recommended)
    || models.find((model) => model.id === 'deepseek-v4-1-flash-efficient')
    || models[0]

  return {
    $schema: 'https://opencode.ai/config.json',
    ...(recommended ? { model: `freebuff/${recommended.id}` } : {}),
    providers: {
      freebuff: {
        name: 'Freebuff (freebuff2api)',
        package: '@opencode/ai/providers/openai-compatible',
        settings: {
          baseURL: baseUrl,
          apiKey,
        },
        models: entries,
      },
    },
  }
}

export function buildUsageInstructions(baseUrl: string, apiKey: string, opencodeConfigPath: string): string {
  return `freebuff2api: how to connect OpenCode
=====================================

API endpoint : ${baseUrl}
API key      : ${apiKey}

The key above was generated on first start and stored in this directory.
Set FREEBUFF_API_KEY to choose your own.

1) Copy the generated OpenCode V2 provider config into OpenCode:

   cp ${opencodeConfigPath} ~/.config/opencode/opencode.json

   (or merge its "providers" block into your existing opencode.json)

2) Make sure OpenCode can reach the endpoint. The generated baseURL is
   ${baseUrl}. When OpenCode runs in another container, point baseURL at
   the service name or published host port of this container instead.

3) Start OpenCode and pick a model or reasoning variant:

   opencode            # choose any freebuff/... model in /models
   opencode models | grep freebuff
   /models             # pick a reasoning effort variant for supported rows

Prompts are typed into the official Freebuff CLI running inside this
container, so each turn uses your Freebuff account's free tier.
`
}

export function writeOpenCodeFiles(
  dir: string,
  input: OpenCodeConfigInput,
): { configPath: string; keyPath: string; instructionsPath: string } | null {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const configPath = path.join(dir, 'opencode.json')
    const keyPath = path.join(dir, 'api-key.txt')
    const instructionsPath = path.join(dir, 'HOW-TO-CONNECT.txt')
    fs.writeFileSync(configPath, `${JSON.stringify(buildOpenCodeConfig(input), null, 2)}\n`)
    fs.writeFileSync(keyPath, `${input.apiKey}\n`, { mode: 0o600 })
    fs.writeFileSync(instructionsPath, buildUsageInstructions(input.baseUrl, input.apiKey, configPath))
    return { configPath, keyPath, instructionsPath }
  } catch {
    return null
  }
}

export { modelReasoningCapability }
