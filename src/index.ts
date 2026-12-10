import type { Context } from '@deepseek-ai/cordis'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { resolveRetryPolicy } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '@deepseek-ai/dsh-llm-pi-ai'
import type { ResolvedPiAiProviderProfile } from '@deepseek-ai/dsh-llm-pi-ai'
import z from '@deepseek-ai/schemastery'
import { googleAiUltraProvider } from '@earendil-works/pi-ai/providers/google-ai-ultra'
import {
  createAuthContext,
  createCredentialStore,
  PROVIDER_ID,
  registerAuthorizationFlow,
} from './auth.js'
import { registerConnectorAccount } from './account.js'

declare module '@deepseek-ai/cordis' {
  interface Events {
    'loader/volatile-update'(): void
  }
}

export const name = 'google-ai-ultra'
export const inject = ['llm']

export interface Config {
  clientId?: string | { get(): string | undefined }
  clientSecret?: string | { get(): string | undefined }
  callbackUrl?: string | { get(): string | undefined }
}

export const Config = z.object({
  clientId: z.string().volatile().description('Google-approved Desktop OAuth client ID for Google AI Ultra.'),
  clientSecret: z.string().role('secret').volatile().description('Google-approved Desktop OAuth client secret for Google AI Ultra.'),
  callbackUrl: z.string().volatile()
    .description('Paste the final oauth2callback URL when the browser cannot reach this Host.'),
})

/** The route's fixed endpoint; pi-ai's provider supplies the models and protocol. */
const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'

/** Adapter limits and the retry policy every request this route serves uses. */
const LIMITS: Pick<ResolvedPiAiProviderProfile,
  | 'streamIdleTimeoutMs' | 'maxRequestImageBytes' | 'maxRequestImages'
  | 'imageOffloadCountQuantum' | 'requestImageBudgetCount' | 'requestImagePixelBudget'> = {
  streamIdleTimeoutMs: 300_000,
  maxRequestImageBytes: 20 * 1024 * 1024,
  maxRequestImages: 50,
  imageOffloadCountQuantum: 10,
  requestImageBudgetCount: 20,
  requestImagePixelBudget: 2048 * 2048,
}

/** Read one volatile config field, or a plain string in a direct mount. */
function readConfigString(value: string | { get(): string | undefined } | undefined): string | undefined {
  const raw = typeof value === 'string' ? value : value?.get()
  return raw?.trim() || undefined
}

function readClientCredentials(ctx: Context, config: Config): { clientId: string; clientSecret: string } | undefined {
  const configId = readConfigString(config.clientId)
  const configSecret = readConfigString(config.clientSecret)
  if (configId && configSecret) {
    return { clientId: configId, clientSecret: configSecret }
  }
  const env = launchEnvironmentOf(ctx)
  for (const [idKey, secretKey] of [
    ['DSH_GOOGLE_AI_ULTRA_CLIENT_ID', 'DSH_GOOGLE_AI_ULTRA_CLIENT_SECRET'],
    ['GOOGLE_AI_ULTRA_CLIENT_ID', 'GOOGLE_AI_ULTRA_CLIENT_SECRET'],
  ] as const) {
    const clientId = env.getFrom(idKey, ['process'])?.value.trim()
    const clientSecret = env.getFrom(secretKey, ['process'])?.value.trim()
    if (clientId && clientSecret) return { clientId, clientSecret }
  }
  return undefined
}

export function apply(ctx: Context, config: Config = {}): void {
  const credentials = createCredentialStore(ctx)
  const authContext = createAuthContext(ctx)
  // The adapter keys its snapshot on this map's identity, so a credential change
  // swaps in a new map; re-registering the route instead would abandon a sign-in
  // still waiting for its browser callback.
  let profiles = new Map<string, ResolvedPiAiProviderProfile>()
  let provider = buildProvider()
  let registration: { replace(routes: string[]): void } | undefined

  const adapter = new PiAiAdapter({
    profiles: () => profiles,
    resolveApiKey: async () => undefined,
    auth: { credentials, authContext },
  })

  ctx.llm.registerConfigurableProviders([
    {
      provider: PROVIDER_ID,
      displayName: 'Google AI Ultra',
      settingsNs: name,
      settingsPath: [],
      defaultBaseURL: BASE_URL,
      nativeAuth: { env: [], oauth: true },
    },
  ])

  const submitPastedUrl = registerConnectorAccount(ctx, provider !== undefined)
  ctx.inject(['authorization'], authorized => registerAuthorizationFlow(
    authorized, () => provider, credentials, authContext,
  ))

  publish()
  ctx.on('loader/volatile-update', () => {
    provider = buildProvider()
    publish()
    const pasted = readConfigString(config.callbackUrl)?.trim()
    if (pasted) submitPastedUrl(pasted)
  })

  /** Serve the current provider, or withdraw the route while none is configured. */
  function publish(): void {
    if (provider === undefined) {
      profiles = new Map()
      if (registration === undefined) return
      registration.replace([])
      return
    }
    profiles = new Map([[PROVIDER_ID, {
      ...LIMITS,
      provider: PROVIDER_ID,
      displayName: provider.name,
      retryPolicy: resolveRetryPolicy(undefined, 'dsh-google-ai-ultra: retryPolicy'),
      piProvider: provider as unknown as NonNullable<ResolvedPiAiProviderProfile['piProvider']>,
      modelErrors: new Map(),
      configuredMaxTokens: new Map(),
    }]])
    if (registration === undefined) registration = ctx.llm.registerAdapter([PROVIDER_ID], adapter)
    else registration.replace([PROVIDER_ID])
  }

  /** Build pi-ai's provider from the OAuth client configured now. */
  function buildProvider(): ReturnType<typeof googleAiUltraProvider> | undefined {
    const client = readClientCredentials(ctx, config)
    return client === undefined ? undefined : googleAiUltraProvider(client)
  }
}
