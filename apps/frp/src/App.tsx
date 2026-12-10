import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, CircleDot, Monitor, Server, Play, RefreshCw, Save, Square, Terminal, TriangleAlert } from 'lucide-react'
import { defaults, request, type TunnelConfig, type TunnelStatus } from './lib'
import { normalizeConfig, normalizeHost } from './config.mjs'
import { CopyButton, ServerGuide } from './guide/SetupGuide'

function errorText(error: unknown) { return error instanceof Error ? error.message : String(error) }
type Tab = 'client' | 'server'
function stateLabel(state: TunnelStatus['state']) {
  return { stopped: '未启动', starting: '启动中', running: '已连接', error: '需要处理' }[state]
}

export default function App() {
  const [tab, setTab] = useState<Tab>('client')
  const [config, setConfig] = useState<TunnelConfig>(defaults)
  const [status, setStatus] = useState<TunnelStatus | null>(null)
  const [instanceId, setInstanceId] = useState('')
  const [webToken, setWebToken] = useState('')
  const [frpToken, setFrpToken] = useState('')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const mounted = useRef(true)
  const configLoaded = useRef(false)

  const load = async (hydrateConfig = false) => {
    try {
      const items = await window.mossApp?.instances.list()
      const item = (items as Array<Record<string, unknown>> | undefined)?.[0]
      const current = await request<TunnelStatus>('status.get')
      if (!mounted.current) return
      setInstanceId(typeof item?.id === 'string' ? item.id : '')
      setStatus(current)
      if (hydrateConfig || !configLoaded.current) {
        setConfig(current.config)
        configLoaded.current = true
      }
    } catch (cause) { if (mounted.current) setError(errorText(cause)) }
  }
  useEffect(() => {
    mounted.current = true
    void load()
    const timer = window.setInterval(() => { void load(false) }, 2500)
    const off = window.mossApp?.events.on('tunnel.changed', value => { if (value && typeof value === 'object') setStatus(value as TunnelStatus) })
    return () => { mounted.current = false; window.clearInterval(timer); off?.() }
  }, [])

  const set = <K extends keyof TunnelConfig>(key: K, value: TunnelConfig[K]) => setConfig(current => ({ ...current, [key]: value }))
  const setAddress = (value: string) => {
    const serverAddr = value.trim()
    const saved = status?.config
    setConfig(current => ({
      ...current, serverAddr,
      frpsAddr: saved?.serverAddr === serverAddr ? saved.frpsAddr : '',
    }))
  }
  const save = async (startAfter = false) => {
    setBusy(startAfter ? 'start' : 'save'); setError(''); setNotice('')
    try {
      if (!instanceId) throw new Error('找不到 App 实例，请重新打开页面')
      const nextConfig = normalizeConfig({ ...config, serverAddr: normalizeHost(config.serverAddr) }) as TunnelConfig
      const publicPorts = [nextConfig.serverPort, nextConfig.vhostHTTPSPort]
      if (publicPorts.some(port => !Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('公网端口必须在 1 到 65535 之间')
      if (nextConfig.forwarding === 'port' && nextConfig.vhostHTTPSPort === nextConfig.serverPort) throw new Error('请选择两个不同的公网端口')
      if (startAfter) {
        if (!frpToken.trim() && !status?.configuredSecrets.frpToken) throw new Error('请从服务器终端复制长密钥，填入「frps 认证密钥」')
        if (webToken ? !/^\d{6}$/.test(webToken) : !status?.configuredSecrets.webToken) throw new Error('请设置六位数字访问码，用于网页登录')
      }
      const secrets: Record<string, string> = {}
      if (webToken) secrets.webToken = webToken
      if (frpToken) secrets.frpToken = frpToken
      await window.mossApp!.instances.update(instanceId, { config: nextConfig, ...(Object.keys(secrets).length ? { secrets } : {}) })
      setConfig(nextConfig)
      setWebToken(''); setFrpToken(''); setNotice('配置已保存')
      if (startAfter) { const next = await request<TunnelStatus>('tunnel.start', {}); setStatus(next); setNotice('独立 Moss Web Host 和 frpc 已启动') }
      else await load(true)
    } catch (cause) { setError(errorText(cause)) }
    finally { if (mounted.current) setBusy('') }
  }
  const stop = async () => {
    setBusy('stop'); setError(''); setNotice('')
    try { const next = await request<TunnelStatus>('tunnel.stop', {}); setStatus(next); setNotice('穿透已停止') }
    catch (cause) { setError(errorText(cause)) }
    finally { if (mounted.current) setBusy('') }
  }

  const statusClass = status?.state || 'stopped'
  return <main className="page">
    <header className="page-header">
      <div className="title-block"><h1>Moss 内网穿透</h1></div>
      <div className={`status-pill ${statusClass}`}><CircleDot size={14}/>{status ? stateLabel(status.state) : '读取中'}</div>
    </header>
    <div className="tabs" role="tablist" aria-label="内网穿透设置">
      {(['client', 'server'] as const).map(key => <button key={key} id={`tab-${key}`} role="tab" type="button"
        aria-selected={tab === key} aria-controls={`panel-${key}`} tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)}
        onKeyDown={event => {
          let next: Tab
          if (event.key === 'Home') next = 'client'
          else if (event.key === 'End') next = 'server'
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') next = key === 'client' ? 'server' : 'client'
          else return
          event.preventDefault(); setTab(next); document.getElementById(`tab-${next}`)?.focus()
        }}>
        {key === 'client' ? <Monitor size={16}/> : <Server size={16}/>}
        {key === 'client' ? '客户端配置' : '服务端安装'}
      </button>)}
    </div>
    <div role="tabpanel" id="panel-client" aria-labelledby="tab-client" hidden={tab !== 'client'}>
      {(error || status?.error) && <div className="banner error" role="alert"><TriangleAlert size={16}/><span>{error || status?.error}</span></div>}
      {notice && <div className="banner notice" role="status"><CheckCircle2 size={16}/><span>{notice}</span></div>}
      <section className="card guide">
        <fieldset className="client-fields" aria-label="客户端连接设置" disabled={!instanceId || !!busy}>
        <div className="form-grid">
          <label className="wide"><span>服务器地址（IP 或域名）</span><input value={config.serverAddr} onChange={e => setAddress(e.target.value)} placeholder="203.0.113.10 或 moss.example.com" autoCapitalize="none" spellCheck={false}/></label>
          <label><span>frps 认证密钥</span><input type="password" autoComplete="new-password" value={frpToken} onChange={e => setFrpToken(e.target.value.trim())} placeholder={status?.configuredSecrets.frpToken ? '已保存，留空沿用' : '粘贴服务器安装时输出的长密钥'}/></label>
          <label><span>网页访问码</span><input type="password" inputMode="numeric" maxLength={6} autoComplete="new-password" value={webToken} onChange={e => setWebToken(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder={status?.configuredSecrets.webToken ? '已保存，留空沿用' : '设置用于网页登录的六位数字'}/></label>
        </div>
        <p className="certificate-note">{config.tlsCertPath && config.tlsKeyPath ? 'HTTPS 使用已配置的站点证书。' : '本机自动生成 HTTPS 证书。首次访问时，浏览器通常会提示证书不受信任，可在下方公网地址处核对指纹。'}</p>
        <details><summary>高级设置</summary><div className="form-grid">
          <label><span>frps 服务端口</span><input type="number" min="1" max="65535" value={config.serverPort} onChange={e => set('serverPort', Number(e.target.value))}/></label>
          <label><span>HTTPS 公网端口</span><input type="number" min="1" max="65535" value={config.vhostHTTPSPort} onChange={e => set('vhostHTTPSPort', Number(e.target.value))}/></label>
          <label><span>本地网关端口</span><input type="number" min="1" max="65534" value={config.localPort} onChange={e => set('localPort', Number(e.target.value))}/></label>
          <label><span>独立 MOSS_HOME</span><input value={config.mossHome} onChange={e => set('mossHome', e.target.value)} placeholder="留空使用 App 私有目录"/></label>
          <label className="wide"><span>Moss 客户端可执行文件</span><input value={config.clientExecutable} onChange={e => set('clientExecutable', e.target.value)} placeholder={status?.clientExecutableHint || '留空自动查找'}/></label>
          <label className="wide check-row"><input type="checkbox" checked={config.autoStart} onChange={e => set('autoStart', e.target.checked)}/><span>启动 Moss 时自动连接</span></label>
        </div>
        <details><summary>使用已有的可信证书</summary>
          <p>已有公共 CA 为这个 IP 或域名签发的证书时，可填写本机文件路径，让浏览器按其信任库验证。</p>
          <div className="form-grid">
            <label><span>证书链文件</span><input value={config.tlsCertPath} onChange={e => set('tlsCertPath', e.target.value.trim())} placeholder="/绝对路径/fullchain.pem"/></label>
            <label><span>私钥文件</span><input value={config.tlsKeyPath} onChange={e => set('tlsKeyPath', e.target.value.trim())} placeholder="/绝对路径/privkey.pem"/></label>
          </div>
        </details></details>
        </fieldset>
        <div className="actions">
          <button disabled={!instanceId || !!busy} onClick={() => void save()}><Save size={16}/>保存配置</button>
          {status?.state === 'running' && <button disabled={!!busy} onClick={() => void stop()}><Square size={15}/>停止</button>}
          <button className="primary" disabled={!instanceId || !!busy || status?.state === 'starting'} onClick={() => void save(true)}>
            {status?.state === 'running' ? <RefreshCw size={15}/> : <Play size={16}/>}
            {busy === 'start' ? '正在连接…' : status?.state === 'running' ? '保存并重启' : '保存并启动'}
          </button>
        </div>
        {status?.publicUrl && <div className="entry"><strong>公网地址</strong><a href={status.publicUrl} target="_blank" rel="noreferrer">{status.publicUrl}</a><CopyButton value={status.publicUrl} label="复制地址"/>{status.certificateFingerprint && <details className="fingerprint"><summary>核对站点证书指纹（SHA-256）</summary><code>{status.certificateFingerprint}</code></details>}</div>}
      </section>
      <details className="card guide logs-card"><summary><Terminal size={16}/> 运行日志</summary>
        <pre>{status?.logs?.length ? status.logs.map(item => `[${item.at.slice(11, 19)}] ${item.source}  ${item.message}`).join('\n') : '启动后显示本机 Web Host 和 frpc 日志。'}</pre>
      </details>
    </div>
    <div role="tabpanel" id="panel-server" aria-labelledby="tab-server" hidden={tab !== 'server'}>
      <ServerGuide config={normalizeConfig(config) as TunnelConfig}/>
    </div>
  </main>
}
