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
}

/**
 * An OpenCode custom provider entry for an OpenAI-compatible endpoint.
 * See https://opencode.ai/docs/providers/ ("Custom providers").
 */
export function buildOpenCodeConfig({ baseUrl, apiKey, models }: OpenCodeConfigInput): Record<string, unknown> {
  const entries: Record<string, unknown> = {}
  for (const model of models) {
    entries[model.id] = {
      name: model.name,
      // Rows with a reasoning effort ladder support reasoning modes.
      reasoning: !!(model.efforts && model.efforts.length),
      ...(model.contextWindow ? { limit: { context: model.contextWindow } } : {}),
    }
  }
  return {
    $schema: 'https://opencode.ai/config.json',
    provider: {
      freebuff: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Freebuff (freebuff2api)',
        options: {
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

1) Copy the generated provider config into OpenCode:

   cp ${opencodeConfigPath} ~/.config/opencode/opencode.json

   (or merge its "provider" block into your existing opencode.json)

2) Make sure OpenCode can reach the endpoint. When OpenCode runs on the
   host and the container publishes port 8080, ${baseUrl} already works.
   When OpenCode runs in another container, point baseURL at the service
   name instead, e.g. http://freebuff2api:8080/v1

3) Start OpenCode and pick a model:

   opencode            # choose any freebuff/... model in /models
   opencode models | grep freebuff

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
