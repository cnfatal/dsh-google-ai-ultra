/**
 * Browser half: the localized configuration form the Plugins page renders for
 * this bundle's `google-ai-ultra` row.
 *
 * @module dsh-google-ai-ultra/client
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
// Type-only merges: the locale registry, the slot registry, and this row's slot.
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ChangeEvent, CSSProperties, ReactElement } from 'react'
import { useCallback, useState } from 'react'

/** This plugin's locale namespace. */
export const NS = 'googleAiUltra'

const zh = {
  clientId: 'OAuth Client ID',
  clientSecret: 'OAuth Client Secret',
  callbackUrl: '回调 URL（可选）',
  clientIdPlaceholder: 'your-client-id.apps.googleusercontent.com',
  clientSecretPlaceholder: 'GOCSPX-…',
  callbackPlaceholder: 'http://127.0.0.1:PORT/oauth2callback?state=…&code=…',
  save: '保存',
  saving: '正在保存…',
  saved: '已保存。返回 Google AI Ultra 后点击「连接」。',
  failed: '保存失败：{message}',
  writeRefused: 'Host 拒绝了这次写入；请刷新后重试。',
  hint: '仅使用经 Google 批准的 Desktop OAuth 客户端；密钥保存在本机 DSH 配置中。',
  callbackHint: '浏览器与 DSH 不在同一台机器时，把浏览器地址栏最终的 oauth2callback URL 粘贴到这里并保存，Host 会用它完成登录。',
  summary: '配置 OAuth Client ID、Client Secret 与回调 URL。',
}

const en: typeof zh = {
  clientId: 'OAuth Client ID',
  clientSecret: 'OAuth Client Secret',
  callbackUrl: 'Callback URL (optional)',
  clientIdPlaceholder: 'your-client-id.apps.googleusercontent.com',
  clientSecretPlaceholder: 'GOCSPX-…',
  callbackPlaceholder: 'http://127.0.0.1:PORT/oauth2callback?state=…&code=…',
  save: 'Save',
  saving: 'Saving…',
  saved: 'Saved. Return to Google AI Ultra and click Connect.',
  failed: 'Could not save: {message}',
  writeRefused: 'The Host refused this write. Reload and try again.',
  hint: 'Use only a Google-approved Desktop OAuth client. The secret stays in this machine’s DSH configuration.',
  callbackHint: 'When the browser cannot reach this Host, paste the final oauth2callback URL from its address bar here and save; the Host finishes the sign-in with it.',
  summary: 'Configure the OAuth Client ID, Client Secret, and callback URL.',
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    googleAiUltra: keyof typeof zh
  }
}

/** One field edit the Plugins page owner applies to this row's namespace. */
interface FieldOp {
  readonly op: 'set'
  readonly path: string[]
  readonly value: string
}

interface Draft {
  readonly clientId: string
  readonly clientSecret: string
  readonly callbackUrl: string
}

/** Props the Plugins page passes to this row's configuration entry. */
type UltraConfigProps = PropsRuntime<'plugins.row.config'> & PropsLocale<typeof NS>

const fieldStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: '4px' }

const inputStyle: CSSProperties = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-alias-border-primary, #444)',
  background: 'var(--dsw-alias-bg-secondary, transparent)',
  color: 'inherit',
  boxSizing: 'border-box',
}

const hintStyle: CSSProperties = { margin: 0, fontSize: '12px', opacity: 0.7 }

/** Read one string field from the Host's resolved or stored section. */
function stringAt(section: Record<string, unknown> | undefined, key: string): string {
  const value = section?.[key]
  return typeof value === 'string' ? value : ''
}

/**
 * Render this row's configuration entry.
 * @param props - the view the page asks for, the Host form, and the bound copy.
 * @returns the one-line summary, or the form with its save control.
 */
function UltraConfig({ view, form, t }: UltraConfigProps): ReactElement {
  const [draft, setDraft] = useState<Draft | undefined>(undefined)
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)

  const value = form?.state.value
  const current: Draft = draft ?? {
    clientId: stringAt(value, 'clientId'),
    clientSecret: stringAt(value, 'clientSecret'),
    callbackUrl: stringAt(value, 'callbackUrl'),
  }
  const writable = form?.state.writable === true

  const edit = (field: keyof Draft) => (event: ChangeEvent<HTMLInputElement>): void => {
    setDraft({ ...current, [field]: event.target.value })
    setStatus('')
  }

  const submit = useCallback(async (): Promise<void> => {
    if (form === undefined) return
    setSaving(true)
    setStatus('')
    const ops: FieldOp[] = [
      { op: 'set', path: ['clientId'], value: current.clientId.trim() },
      { op: 'set', path: ['clientSecret'], value: current.clientSecret.trim() },
    ]
    const callbackUrl = current.callbackUrl.trim()
    if (callbackUrl !== '') ops.push({ op: 'set', path: ['callbackUrl'], value: callbackUrl })
    try {
      setStatus(await form.mutate(ops) ? t('saved') : t('writeRefused'))
    } catch (error: unknown) {
      setStatus(t('failed').replace('{message}', error instanceof Error ? error.message : String(error)))
    } finally {
      setSaving(false)
    }
  }, [form, current.clientId, current.clientSecret, current.callbackUrl, t])

  if (view === 'summary') return <span>{t('summary')}</span>

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      style={{ display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '520px' }}
    >
      <label style={fieldStyle}>
        <span>{t('clientId')}</span>
        <input
          type="text"
          value={current.clientId}
          placeholder={t('clientIdPlaceholder')}
          disabled={!writable}
          onChange={edit('clientId')}
          style={inputStyle}
        />
      </label>
      <label style={fieldStyle}>
        <span>{t('clientSecret')}</span>
        <input
          type="password"
          value={current.clientSecret}
          placeholder={t('clientSecretPlaceholder')}
          disabled={!writable}
          onChange={edit('clientSecret')}
          style={inputStyle}
        />
      </label>
      <p style={hintStyle}>{t('hint')}</p>
      <label style={fieldStyle}>
        <span>{t('callbackUrl')}</span>
        <input
          type="text"
          value={current.callbackUrl}
          placeholder={t('callbackPlaceholder')}
          disabled={!writable}
          onChange={edit('callbackUrl')}
          style={inputStyle}
        />
      </label>
      <p style={hintStyle}>{t('callbackHint')}</p>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <button
          type="submit"
          disabled={saving || !writable || current.clientId.trim() === '' || current.clientSecret.trim() === ''}
          style={{
            padding: '6px 14px',
            borderRadius: '6px',
            border: 'none',
            background: 'var(--dsw-alias-accent-primary, #2563eb)',
            color: '#fff',
            cursor: saving ? 'wait' : 'pointer',
          }}
        >
          {saving ? t('saving') : t('save')}
        </button>
        {status === '' ? null : <span role="status" style={{ fontSize: '13px', opacity: 0.85 }}>{status}</span>}
      </div>
    </form>
  )
}

/** Services these registrations need: the row's configuration slot and the copy registry. */
export const inject = ['slots', 'locale']

/**
 * Register this plugin's dictionaries and its row configuration entry.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'google-ai-ultra: dictionaries')
  ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
    name: 'plugins.row.config',
    key: 'dsh-google-ai-ultra#google-ai-ultra',
    locale: NS,
  }, UltraConfig))
}
