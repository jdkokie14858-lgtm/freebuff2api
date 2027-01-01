// Freebuff catalog snapshot used as the fallback model list.
//
// The live list always comes from the account itself (GET /api/v1/freebuff/models,
// the same wire the official CLI speaks). This snapshot only keeps /v1/models
// answerable when the catalog cannot be reached. It mirrors the CLI's compiled
// catalog as of 2026-11-29 (SimonStnn/freebuff-opencode-plugin, MIT); locked
// and paid-plan rows are omitted.
//
// Tuple: [id, key, name, price, contextWindow, multimodal, section]
import type { FreebuffModel } from './types.js'

type Row = [string, string, string, number | null, number, boolean, string]

const ROWS: Row[] = [
  ['deepseek-v4-1-flash-fast', 'm-096e75164d', 'DeepSeek V4.1 Flash Fast', 15, 1048576, true, 'premium'],
  ['mimo-2-7-max', 'm-57c6b024f4', 'MiMo 2.7 Max', null, 262144, false, 'optimized'],
  ['codestral-4', 'm-07a7ad9f65', 'Codestral 4', null, 256000, false, 'optimized'],
  ['deepseek-v4-1-flash', 'm-8db1ccbba6', 'DeepSeek V4.1 Flash', 10, 1048576, true, 'premium'],
  ['malibu-2', 'm-2159aca6bd', 'Malibu 2', null, 256000, false, 'powerful'],
  ['qwen4-flash', 'm-c21aa605ff', 'Qwen4 Flash', null, 1000000, false, 'optimized'],
  ['magistral-medium-2', 'm-94ee4aa267', 'Magistral Medium 2', null, 128000, false, 'optimized'],
  ['deepseek-v4-2-pro', 'm-233adb7622', 'DeepSeek V4.2 Pro', null, 262144, false, 'optimized'],
  ['minimax-m4-pro', 'm-1e120b30d8', 'MiniMax M4 Pro', null, 1000000, false, 'powerful'],
  ['reka-core-3', 'm-a11b9b28ef', 'Reka Core 3', null, 128000, true, 'optimized'],
  ['solar-mini-4', 'm-69307952f8', 'Solar Mini 4', 0, 500000, false, 'standard'],
  ['deepseek-coder-v4', 'm-c951bf2cf2', 'DeepSeek Coder V4', null, 262144, false, 'optimized'],
  ['solar-pro-4', 'm-9a7e098cc1', 'Solar Pro 4', 0, 500000, false, 'standard'],
  ['claude-opus-5-5-early-access', 'm-61c4e07427', 'Claude Opus 5.5 (early access)', null, 400000, true, 'powerful'],
  ['laguna-m-3', 'm-79ba3d25a8', 'Laguna M 3', null, 256000, false, 'optimized'],
  ['minimax-m3-5', 'm-b8eb688600', 'MiniMax M3.5', null, 204800, false, 'optimized'],
  ['nova-3-premier', 'm-046e35d6fc', 'Nova 3 Premier', null, 1000000, true, 'powerful'],
  ['gemma-5-54b', 'm-6ef6b6b89b', 'Gemma 5 54B', null, 256000, true, 'optimized'],
  ['kimi-k4-preview', 'm-02e17360de', 'Kimi K4 Preview', null, 262144, false, 'optimized'],
  ['shinka-2', 'm-4cfb5f9858', 'Shinka 2', null, 128000, false, 'optimized'],
  ['deepseek-v4-1-flash-efficient', 'm-61c26317cc', 'DeepSeek V4.1 Flash Efficient', 5, 200000, true, 'standard'],
  ['nemotron-4-ultra', 'm-0cda37c910', 'Nemotron 4 Ultra', null, 256000, false, 'optimized'],
  ['glyph-cluster', 'm-02244092cb', 'Glyph Cluster', 0, 256000, false, 'standard'],
  ['gemini-3-8-pro-preview', 'm-e0ae3cb3e2', 'Gemini 3.8 Pro Preview', null, 1000000, true, 'powerful'],
  ['nemotron-3-5-lightning', 'm-ddc687c50f', 'Nemotron 3.5 Lightning', 0, 256000, false, 'standard'],
  ['gpt-6-2', 'm-ce28b475d3', 'GPT-6.2', null, 400000, true, 'powerful'],
  ['beam-1-0', 'm-9877f4d3ee', 'Beam 1.0', 0, 256000, false, 'standard'],
  ['minimax-m4', 'm-cc776ca298', 'MiniMax M4', null, 204800, false, 'optimized'],
  ['qwen4-coder-max', 'm-eb6845a5c2', 'Qwen4 Coder Max', null, 262144, false, 'optimized'],
  ['claude-fable-5-2', 'm-2d1d8d5679', 'Claude Fable 5.2', null, 400000, true, 'powerful'],
  ['deepseek-v5-preview', 'm-8d40fa364e', 'DeepSeek V5 Preview', null, 262144, false, 'optimized'],
  ['ember-alpha', 'm-9d444a6595', 'Ember Alpha', null, 256000, false, 'powerful'],
  ['grok-5-code', 'm-b61239a232', 'Grok 5 Code', null, 256000, false, 'powerful'],
  ['granite-5-code', 'm-18b6ae5725', 'Granite 5 Code', null, 128000, false, 'optimized'],
  ['gpt-oss-3-240b', 'm-12c2c1637d', 'gpt-oss-3 240B', null, 262144, false, 'optimized'],
  ['kimi-k3-5-turbo', 'm-ca63e6401a', 'Kimi K3.5 Turbo', null, 262144, false, 'optimized'],
  ['olmo-4-think', 'm-d340820eb2', 'OLMo 4 Think', null, 64000, false, 'optimized'],
  ['quasar-beta', 'm-52ce2295e0', 'Quasar Beta', null, 1000000, false, 'optimized'],
  ['baichuan-5', 'm-671f89d638', 'Baichuan 5', null, 128000, false, 'optimized'],
  ['o7-preview', 'm-2d6d04d645', 'o7 Preview', null, 256000, false, 'powerful'],
  ['comet-preview', 'm-43b68642d1', 'Comet Preview', null, 256000, false, 'powerful'],
  ['qwen4-max', 'm-e7de379db5', 'Qwen4 Max', null, 1000000, true, 'powerful'],
  ['deepseek-r3', 'm-8553a76130', 'DeepSeek R3', null, 163840, false, 'optimized'],
  ['jamba-3-large', 'm-487f7190c9', 'Jamba 3 Large', null, 512000, false, 'powerful'],
  ['grok-5', 'm-957cce34bf', 'Grok 5', null, 2000000, true, 'powerful'],
  ['qwen4-5-plus-preview', 'm-3fa769f785', 'Qwen4.5 Plus Preview', null, 1000000, true, 'optimized'],
  ['glm-5-5-air', 'm-427ce93ba3', 'GLM 5.5 Air', null, 128000, false, 'optimized'],
  ['mimo-3-flash', 'm-d5f2f42c48', 'MiMo 3 Flash', null, 262144, false, 'optimized'],
]

export const FALLBACK_MODELS: FreebuffModel[] = ROWS.map(([id, key, name, price, contextWindow, multimodal, section]) => ({
  id,
  key,
  name,
  price,
  contextWindow,
  multimodal,
  section,
  access: 'open',
}))
