import type { Context } from '@deepseek-ai/cordis'
import type {
  AuthorizationPrompt,
  AuthorizationSession,
} from '@deepseek-ai/dsh-authorization'
import {
  credentialKey,
  credentialKeyId,
  credentialKeyScope,
  isCredentialKeySegment,
} from '@deepseek-ai/dsh-credentials'
import type { CredentialKey, CredentialProvider, CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type {
  AuthContext,
  AuthEvent,
  AuthPrompt,
  Credential,
  CredentialInfo,
  CredentialStore,
  Provider,
} from '@earendil-works/pi-ai'
import { builtinModels } from '@earendil-works/pi-ai/providers/all'

export const PROVIDER_ID = 'google-ai-ultra'
export const RECORD_SCOPE = 'dsh-google-ai-ultra'
export const CREDENTIAL_KEY: CredentialKey = credentialKey(RECORD_SCOPE, PROVIDER_ID)

function toPiCredential(record: CredentialRecord | undefined): Credential | undefined {
  if (record === undefined || record.kind !== 'grant') return undefined
  return record.payload as Credential
}

function toRecord(credential: Credential): CredentialRecord {
  return { kind: 'grant', payload: JSON.parse(JSON.stringify(credential)) as unknown }
}

function requireWritableStore(ctx: Context): CredentialProvider {
  const credentials = ctx.get('credentials')
  if (credentials === undefined) {
    throw new LlmError(
      'dsh-google-ai-ultra: no credentials service is mounted; mount dsh-credentials-local to sign in',
      'NO_CREDENTIAL_STORE',
    )
  }
  return credentials
}

export function createCredentialStore(ctx: Context): CredentialStore {
  return {
    async read(providerId) {
      const credentials = ctx.get('credentials')
      if (credentials === undefined || !isCredentialKeySegment(providerId)) return undefined
      return toPiCredential(await credentials.readRecord(credentialKey(RECORD_SCOPE, providerId)))
    },
    async list(): Promise<readonly CredentialInfo[]> {
      const stored = (await ctx.get('credentials')?.listRecords()) ?? []
      const mine: CredentialInfo[] = []
      for (const entry of stored) {
        if (credentialKeyScope(entry.key) !== RECORD_SCOPE) continue
        mine.push({
          providerId: credentialKeyId(entry.key),
          type: 'oauth',
        })
      }
      return mine
    },
    async modify(providerId, mutate) {
      const stored = await requireWritableStore(ctx).modifyRecord(
        credentialKey(RECORD_SCOPE, providerId),
        async (current) => {
          const next = await mutate(toPiCredential(current))
          return next === undefined ? undefined : toRecord(next)
        },
      )
      return toPiCredential(stored)
    },
    async delete(providerId) {
      if (!isCredentialKeySegment(providerId)) return
      await requireWritableStore(ctx).deleteRecord(credentialKey(RECORD_SCOPE, providerId))
    },
  }
}

export function createAuthContext(ctx: Context): AuthContext {
  return {
    async env(name) {
      return launchEnvironmentOf(ctx).get(name)?.value
    },
    async fileExists() {
      return false
    },
  }
}

function relayEvent(event: AuthEvent, session: AuthorizationSession): void {
  switch (event.type) {
    case 'info': {
      const link = event.links?.[0]
      session.notify({
        message: event.message,
        ...(link === undefined ? {} : { url: link.url }),
      })
      return
    }
    case 'auth_url':
      session.notify({
        message: event.instructions ?? 'Open this page to continue signing in.',
        url: event.url,
      })
      return
    case 'progress':
      session.notify({ message: event.message })
      return
    default:
      session.notify({ message: 'Signing in…' })
  }
}

function restatePrompt(prompt: AuthPrompt): AuthorizationPrompt {
  const signal = prompt.signal === undefined ? {} : { signal: prompt.signal }
  if (prompt.type === 'select') {
    return { ...signal, kind: 'select', message: prompt.message, options: prompt.options }
  }
  return {
    ...signal,
    kind: prompt.type === 'secret' ? 'secret' : 'text',
    message: prompt.message,
    ...(prompt.placeholder === undefined ? {} : { placeholder: prompt.placeholder }),
  }
}

/**
 * Offer Google AI Ultra sign-in through the native authorization seam.
 * @param ctx - context owning the flow.
 * @param current - reads the provider for the OAuth client configured now.
 * @param credentials - pi-ai credential store backed by DSH records.
 * @param authContext - ambient authentication answers for pi-ai.
 */
export function registerAuthorizationFlow(
  ctx: Context,
  current: () => Provider | undefined,
  credentials: CredentialStore,
  authContext: AuthContext,
): void {
  const oauth = current()?.auth.oauth
  if (oauth === undefined) return
  ctx.authorization.registerFlow({
    key: CREDENTIAL_KEY,
    label: 'Google AI Ultra',
    methods: [{ id: 'oauth', label: oauth.loginLabel ?? oauth.name }],
    async run(session) {
      const provider = current()
      if (provider === undefined) {
        throw new Error('dsh-google-ai-ultra: OAuth client credentials are not configured')
      }
      const models = builtinModels({ credentials, authContext })
      models.clearProviders()
      models.setProvider(provider)
      await models.login(provider.id, 'oauth', {
        signal: session.signal,
        notify: (event) => {
          relayEvent(event, session)
        },
        prompt: prompt => session.prompt(restatePrompt(prompt)),
      })
    },
  })
}
