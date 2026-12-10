import { createAppClient } from '@moss/app-sdk/ui'
import type { AppUiApi } from '@moss/app-sdk'
import { DEFAULT_CONFIG } from './config.mjs'

declare global { interface Window { mossApp?: AppUiApi } }

export const client = window.mossApp ? createAppClient(window.mossApp) : null
export type TunnelConfig = {
  clientExecutable: string
  clientAppPath: string
  mossHome: string
  serverAddr: string
  serverPort: number
  localPort: number
  vhostHTTPSPort: number
  forwarding: 'port' | 'vhost'
  frpsAddr: string
  tlsCertPath: string
  tlsKeyPath: string
  autoStart: boolean
  accessCodeMaxAttempts: number
  accessCodeValidityMinutes: number
}
export type TunnelStatus = {
  state: 'stopped' | 'starting' | 'running' | 'error'
  error: string | null
  startedAt: string | null
  certificateFingerprint: string
  publicUrl: string
  localUrl: string
  webRunning: boolean
  frpcRunning: boolean
  accessCodeExpiresAt: number | null
  configured: boolean
  clientExecutableHint?: string
  mossHome?: string
  config: TunnelConfig
  configuredSecrets: { webToken: boolean; frpToken: boolean }
  logs: Array<{ at: string; source: string; message: string }>
}
export const defaults: TunnelConfig = { ...DEFAULT_CONFIG, forwarding: 'port' }

export async function request<T>(name: string, input: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  if (!client) throw new Error('请在 Moss 中安装并打开此 App。')
  return client.actions.invoke(name, input, { signal, timeoutMs: name === 'tunnel.start' || name === 'tunnel.restart' ? 65000 : 30000 }) as Promise<T>
}
