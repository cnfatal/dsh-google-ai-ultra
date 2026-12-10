import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type {} from '@deepseek-ai/dsh-client-ui-connector-account'
import type {
  ConnectorAccountButton,
  ConnectorAccountCopy,
  ConnectorAccountDisplay,
  ConnectorAccountSource,
  ConnectorAccountView,
  ConnectorOperationId,
} from '@deepseek-ai/dsh-client-ui-connector-account/types'
import { CREDENTIAL_KEY, PROVIDER_ID } from './auth.js'

type AccountState = 'unconfigured' | 'checking' | 'connected' | 'disconnected'
type OperationKind = 'connect' | 'sign-out'
type OperationPhase = 'starting' | 'waiting' | 'signing-out'
type UltraAccountView = ConnectorAccountView<AccountState, OperationKind, OperationPhase, string>

/** English and Simplified Chinese text for one card label. */
const L = (en: string, zh: string): { en: string; zh: string } => ({ en, zh })

const COPY: ConnectorAccountCopy = {
  title: L('Google AI Ultra account', 'Google AI Ultra 账号'),
  hint: L(
    'Authorization completes in a browser on the computer running DSH.',
    '授权将在运行 DSH 的本机浏览器中完成。',
  ),
  activation: {
    title: L('Connect Google AI Ultra', '连接 Google AI Ultra'),
    body: L(
      'Sign in with your Google AI Ultra account to use Gemini models.',
      '登录 Google AI Ultra 账号以使用 Gemini 模型。',
    ),
    connect: L('Connect', '连接'),
  },
}

/** The Unpaid Services notice Google's branding rules ask clients to show at sign-in. */
interface TermsNotice {
  readonly message: string
  readonly url: string
}

function presentAccount(view: UltraAccountView, terms: TermsNotice | undefined): ConnectorAccountDisplay {
  if (view.account === 'unconfigured') {
    return {
      phase: 'unavailable',
      status: L('OAuth client not configured', '未配置 OAuth 客户端'),
      detail: L(
        'Set clientId and clientSecret in this plugin\'s settings (or via DSH_GOOGLE_AI_ULTRA_CLIENT_ID / DSH_GOOGLE_AI_ULTRA_CLIENT_SECRET).',
        '请在插件设置中填写 clientId 和 clientSecret（或通过环境变量 DSH_GOOGLE_AI_ULTRA_CLIENT_ID / DSH_GOOGLE_AI_ULTRA_CLIENT_SECRET 提供）。',
      ),
      buttons: [],
      notes: [],
    }
  }

  if (view.operation?.kind === 'connect') {
    const url = view.operation.authorizationUrl
    const buttons: ConnectorAccountButton[] = []
    if (url !== undefined) {
      buttons.push({
        label: L('Open authorization page', '打开授权页面'),
        command: { kind: 'open' },
        variant: 'primary',
      })
    }
    buttons.push({ label: L('Cancel', '取消'), command: { kind: 'cancel' } })
    return {
      phase: 'connecting',
      status: L('Waiting for Google sign-in…', '等待 Google 登录…'),
      buttons,
      notes: terms === undefined
        ? []
        : [{
            text: L(
              `${terms.message} ${terms.url}`,
              `Google AI Ultra 计划的请求遵循 Google 的 Unpaid Services 条款：Google 可能记录并审查提示词与回复。${terms.url}`,
            ),
          }],
    }
  }

  if (view.operation?.kind === 'sign-out') {
    return {
      phase: 'checking',
      status: L('Signing out…', '正在退出登录…'),
      buttons: [],
      notes: [],
    }
  }

  const failure = view.result?.outcome === 'failed'
    ? {
        text: L('Google AI Ultra sign-in did not complete.', 'Google AI Ultra 登录未完成。'),
        ...(view.result.failure === undefined ? {} : { details: [view.result.failure] }),
      }
    : undefined

  if (view.account === 'checking') {
    return { phase: 'checking', status: L('Checking account…', '正在检查账号…'), buttons: [], notes: [] }
  }

  if (view.account === 'connected') {
    return {
      phase: 'connected',
      status: L('Connected', '已连接'),
      badge: L('Connected', '已连接'),
      buttons: [
        { label: L('Authorize again', '重新授权'), command: { kind: 'start', operation: 'connect' } },
        {
          label: L('Sign out', '退出登录'),
          command: { kind: 'start', operation: 'sign-out' },
          confirm: {
            title: L('Sign out of Google AI Ultra?', '退出 Google AI Ultra 登录？'),
            body: L('This removes the saved OAuth grant from DSH.', '这将从 DSH 中删除已保存的 OAuth 凭据。'),
            label: L('Sign out', '退出登录'),
          },
        },
      ],
      notes: [],
      ...(failure === undefined ? {} : { failure }),
    }
  }

  return {
    phase: 'disconnected',
    status: L('Not connected', '未连接'),
    buttons: [{ label: L('Connect', '连接'), command: { kind: 'start', operation: 'connect' }, variant: 'primary' }],
    connect: { kind: 'start', operation: 'connect' },
    notes: [],
    ...(failure === undefined ? {} : { failure }),
  }
}

/**
 * Track the account this Host holds and the operations the Plugins page starts.
 * @param ctx - context owning the account.
 * @param configured - whether OAuth client credentials are present.
 */
function createAccountSource(ctx: Context, configured: boolean): {
  source: ConnectorAccountSource<UltraAccountView>
  terms: () => TermsNotice | undefined
  submitPastedUrl: (url: string) => void
} {
  const listeners = new Set<() => void>()
  let view: UltraAccountView = { account: configured ? 'checking' : 'unconfigured' }
  let terms: TermsNotice | undefined
  let abort: AbortController | undefined
  let prompt: { resolve: (value: string) => void } | undefined

  const emit = (next: UltraAccountView): void => {
    view = next
    for (const listener of listeners) listener()
  }

  const check = async (): Promise<void> => {
    if (!configured || view.operation !== undefined) return
    const record = await ctx.get('credentials')?.readRecord(CREDENTIAL_KEY)
    emit({ ...view, account: record === undefined ? 'disconnected' : 'connected' })
  }
  void check()

  const signIn = async (id: ConnectorOperationId): Promise<void> => {
    const authorization = ctx.get('authorization')
    if (authorization === undefined) throw new Error('dsh-google-ai-ultra: authorization service is not available')
    const controller = new AbortController()
    abort = controller
    // Only the first URL is the consent page; the notice pi-ai reports next
    // carries the Unpaid Services link and must not replace it.
    let consent: string | undefined
    try {
      const outcome = await authorization.begin({
        key: CREDENTIAL_KEY,
        method: 'oauth',
        signal: controller.signal,
        interaction: {
          notify(notice) {
            if (notice.url === undefined || view.operation?.id !== id) return
            if (consent !== undefined) {
              terms = { message: notice.message, url: notice.url }
              emit({ ...view })
              return
            }
            consent = notice.url
            emit({
              account: view.account,
              operation: { id, kind: 'connect', phase: 'waiting', cancellable: true, authorizationUrl: consent },
            })
          },
          // The loopback callback normally finishes sign-in itself. A browser on
          // another machine cannot reach this Host's port, so the settings page
          // offers the callback URL to paste here.
          prompt: () => new Promise<string>((resolve) => {
            prompt = { resolve }
          }),
        },
      })
      emit(outcome.status === 'authorized'
        ? { account: 'connected', result: { id, kind: 'connect', outcome: 'succeeded' } }
        : { account: view.account, result: { id, kind: 'connect', outcome: 'cancelled' } })
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      emit({ account: view.account, result: { id, kind: 'connect', outcome: 'failed', failure: message } })
    } finally {
      abort = undefined
      prompt = undefined
    }
  }

  const source: ConnectorAccountSource<UltraAccountView> = {
    snapshot: () => view,
    observe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    refresh() {
      void check()
    },
    async start(kind) {
      const id = brandString<ConnectorOperationId>(randomUUID())
      if (kind === 'connect') {
        emit({ account: view.account, operation: { id, kind: 'connect', phase: 'starting', cancellable: true } })
        void signIn(id)
        return id
      }
      emit({ account: view.account, operation: { id, kind: 'sign-out', phase: 'signing-out', cancellable: false } })
      try {
        await ctx.get('credentials')?.deleteRecord(CREDENTIAL_KEY)
        emit({ account: 'disconnected', result: { id, kind: 'sign-out', outcome: 'succeeded' } })
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        emit({ account: view.account, result: { id, kind: 'sign-out', outcome: 'failed', failure: message } })
      }
      return id
    },
    async cancel(id) {
      if (view.operation?.id !== id) return
      abort?.abort()
      ctx.get('authorization')?.cancel(CREDENTIAL_KEY)
    },
  }

  return {
    source,
    terms: () => terms,
    submitPastedUrl: (url) => {
      prompt?.resolve(url)
    },
  }
}

/**
 * Register the Plugins page account for Google AI Ultra.
 * @param ctx - context owning the registration.
 * @param configured - whether OAuth client credentials are present.
 * @returns a bridge that resolves the waiting manual prompt with a pasted callback URL.
 */
export function registerConnectorAccount(ctx: Context, configured: boolean): (url: string) => void {
  const { source, terms, submitPastedUrl } = createAccountSource(ctx, configured)
  ctx.inject(['connectorAccounts'], (scope) => {
    scope.effect(
      () => scope.connectorAccounts.register({
        key: PROVIDER_ID,
        packageName: 'dsh-google-ai-ultra',
        source,
        copy: COPY,
        operations: [
          { kind: 'connect', notice: L('Google AI Ultra connected', 'Google AI Ultra 已连接') },
          { kind: 'sign-out', notice: L('Signed out of Google AI Ultra', '已退出 Google AI Ultra 登录') },
        ],
        present: view => presentAccount(view, terms()),
      }),
      'dsh-google-ai-ultra: Plugins page account',
    )
  })
  return submitPastedUrl
}
