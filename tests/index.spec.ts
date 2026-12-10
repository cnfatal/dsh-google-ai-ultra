import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AuthorizationService from '@deepseek-ai/dsh-authorization'
import { brandString } from '@deepseek-ai/dsh-brand'
import LocalCredentialProvider from '@deepseek-ai/dsh-credentials-local'
import LlmRuntime, { BlockAssembler, createMessage, createUserMessage, userAgent } from '@deepseek-ai/dsh-llm'
import type { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import * as GoogleAiUltraPlugin from '../src/index.js'
import { CREDENTIAL_KEY, PROVIDER_ID } from '../src/auth.js'

let tempDir: string | undefined
let ctx: Context | undefined

afterEach(async () => {
  await ctx?.fiber.dispose()
  ctx = undefined
  if (tempDir !== undefined) {
    await rm(tempDir, { recursive: true, force: true })
    tempDir = undefined
  }
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function sseResponse(...events: object[]): Response {
  return new Response(
    events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}

describe('dsh-google-ai-ultra', () => {
  it('stays dormant without crashing when OAuth client credentials are not configured', async () => {
    vi.stubEnv('DSH_GOOGLE_AI_ULTRA_CLIENT_ID', '')
    vi.stubEnv('DSH_GOOGLE_AI_ULTRA_CLIENT_SECRET', '')
    ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(GoogleAiUltraPlugin, {})
    // Without an OAuth client there is no provider to serve, so no route is
    // registered and the model picker stays untouched.
    expect(ctx.llm.listProviders().map(p => p.id)).not.toContain(PROVIDER_ID)
  })

  it('signs in with OAuth/DPoP, refreshes token, and streams tool calls through PiAiAdapter', async () => {
    const model = 'gemini-4-hydrogen'
    const scope = 'https://www.googleapis.com/auth/generative-language.peruserquota'

    tempDir = await mkdtemp(join(tmpdir(), 'dsh-google-ai-ultra-'))
    ctx = new Context()
    await ctx.plugin(LlmRuntime)
    await ctx.plugin(LocalCredentialProvider, { path: join(tempDir, '.credentials.yaml'), watch: false })
    await ctx.plugin(AuthorizationService)
    const pluginFork = await ctx.plugin(GoogleAiUltraPlugin, {
      clientId: 'test-dsh-client',
      clientSecret: 'test-dsh-secret',
    })

    expect(ctx.llm.listProviders().map(p => p.id)).toContain(PROVIDER_ID)
    expect(await ctx.llm.listModels(PROVIDER_ID)).toContainEqual(
      expect.objectContaining({ id: model, inputModalities: ['text', 'image'] }),
    )
    expect(ctx.authorization.describe(CREDENTIAL_KEY)?.methods.map(m => m.id)).toEqual(['oauth'])

    let authUrl = new URL('https://invalid.example')
    const grants: string[] = []
    const requests: unknown[] = []

    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
      const headers = new Headers(init.headers)
      if (url === 'https://oauth2.googleapis.com/token') {
        const body = new URLSearchParams(String(init.body))
        const grant = body.get('grant_type') ?? ''
        grants.push(grant)
        expect(headers.get('dpop')).toBeTruthy()
        if (grant === 'authorization_code') {
          const claims = {
            iss: 'https://accounts.google.com',
            aud: 'test-dsh-client',
            exp: Date.now() / 1000 + 3600,
            nonce: authUrl.searchParams.get('nonce'),
          }
          const payload = Buffer.from(JSON.stringify(claims)).toString('base64url')
          return Promise.resolve(Response.json({
            access_token: 'expiring-access',
            refresh_token: 'test-refresh',
            expires_in: 1,
            scope,
            id_token: `hdr.${payload}.sig`,
          }))
        }
        return Promise.resolve(Response.json(
          { access_token: 'fresh-access', expires_in: 3600 },
          { headers: { 'DPoP-Nonce': 'next-nonce' } },
        ))
      }

      expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions:createPerUserQuota')
      expect(headers.get('authorization')).toBe('Bearer fresh-access')
      expect(headers.get('user-agent')).toBe(userAgent())
      requests.push(JSON.parse(String(init.body)))

      if (requests.length === 1) {
        return Promise.resolve(sseResponse(
          { event_type: 'step.start', index: 0, step: { type: 'thought', signature: 'sig-1' } },
          { event_type: 'step.delta', index: 0, delta: { type: 'thought_summary', content: { type: 'text', text: 'Thinking' } } },
          { event_type: 'step.stop', index: 0 },
          { event_type: 'step.start', index: 1, step: { type: 'function_call', name: 'count', id: 'call-1' } },
          { event_type: 'step.delta', index: 1, delta: { type: 'arguments_delta', arguments: '{"value":2}' } },
          { event_type: 'step.stop', index: 1 },
          { event_type: 'interaction.completed', interaction: { id: 'int-1', status: 'requires_action' } },
        ))
      }
      return Promise.resolve(sseResponse(
        { event_type: 'step.start', index: 0, step: { type: 'model_output' } },
        { event_type: 'step.delta', index: 0, delta: { type: 'text', text: 'Two' } },
        { event_type: 'step.stop', index: 0 },
        { event_type: 'interaction.completed', interaction: { id: 'int-2', status: 'completed' } },
      ))
    }))

    const authOutcome = await ctx.authorization.begin({
      key: CREDENTIAL_KEY,
      method: 'oauth',
      interaction: {
        notify(notice) {
          if (notice.url?.startsWith('https://accounts.google.com/')) {
            authUrl = new URL(notice.url)
          }
        },
        prompt() {
          const redirect = new URL(authUrl.searchParams.get('redirect_uri') ?? '')
          redirect.searchParams.set('state', authUrl.searchParams.get('state') ?? '')
          redirect.searchParams.set('code', 'test-code')
          return Promise.resolve(redirect.href)
        },
      },
    })
    expect(authOutcome).toEqual({ status: 'authorized' })

    const userMsg = createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'count' }] })
    const tools = [{ name: 'count', description: 'Count', parameters: { type: 'object', properties: { value: { type: 'number' } } } }]
    const effort = brandString<ReasoningEffortId>('xhigh')

    const first = new BlockAssembler()
    for await (const chunk of ctx.llm.stream({ provider: PROVIDER_ID, model, tools, reasoningEffort: effort, messages: [userMsg] })) {
      first.push(chunk)
    }
    expect(first.finish).toEqual({ kind: 'tool-calls' })
    const firstMsg = first.message({
      provider: PROVIDER_ID,
      model,
      ...(first.replayState === undefined ? {} : { replayState: first.replayState }),
    })
    const call = firstMsg.content.find(block => block.type === 'tool-call')
    expect(call).toMatchObject({ id: 'call-1', name: 'count', arguments: '{"value":2}' })

    const toolResult = createMessage({
      role: 'tool',
      source: { kind: 'tool', callId: 'call-1' },
      toolCallId: 'call-1',
      content: [{ type: 'text', text: '2' }],
    })
    const second = new BlockAssembler()
    for await (const chunk of ctx.llm.stream({
      provider: PROVIDER_ID,
      model,
      tools,
      reasoningEffort: effort,
      messages: [userMsg, firstMsg, toolResult],
    })) {
      second.push(chunk)
    }
    expect(second.finish).toEqual({ kind: 'stop' })
    expect(second.blocks()).toEqual([{ type: 'text', text: 'Two' }])
    expect(grants).toEqual(['authorization_code', 'refresh_token'])
    expect(requests[0]).toMatchObject({ model, stream: true, store: false, generation_config: { thinking_level: 'xhigh' } })

    await pluginFork.dispose()
    expect(ctx.authorization.describe(CREDENTIAL_KEY)).toBeUndefined()
  })
})
