export const DEFAULT_CONFIG = Object.freeze({
  serverAddr: '', serverPort: 7072, vhostHTTPSPort: 7073,
  forwarding: 'port', frpsAddr: '',
  tlsCertPath: '', tlsKeyPath: '',
  localPort: 43128, sharedDesktop: true, autoStart: false,
  accessCodeMaxAttempts: 5, accessCodeValidityMinutes: 5,
})

export function normalizeConfig(value = {}) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const { proxyType, customDomain, subdomain, remotePort, clientExecutable, clientAppPath, mossHome, ...settings } = raw
  const config = { ...DEFAULT_CONFIG, ...settings }
  if (raw.sharedDesktop !== true) config.autoStart = false
  config.sharedDesktop = true
  const legacyMode = proxyType ?? (!raw.forwarding && remotePort !== undefined ? 'tcp' : undefined)
  if (legacyMode === 'https' || legacyMode === 'http') {
    // Existing virtual hosts may dial a different address from the public site.
    const site = customDomain || (subdomain ? `${subdomain}.${config.serverAddr}` : config.serverAddr)
    config.frpsAddr = site === config.serverAddr ? '' : config.serverAddr
    config.serverAddr = site
    config.forwarding = 'vhost'
    config.serverPort = raw.serverPort ?? 7000
    config.vhostHTTPSPort = raw.vhostHTTPSPort ?? (legacyMode === 'https' ? 443 : 7073)
  } else if (legacyMode === 'tcp') {
    config.serverPort = raw.serverPort ?? 7000
    config.vhostHTTPSPort = remotePort ?? 43128
  }
  if (legacyMode && legacyMode !== 'https') {
    // Old direct/HTTP modes ignored any leftover paths in their forms.
    config.tlsCertPath = ''
    config.tlsKeyPath = ''
  }
  if (config.forwarding === 'vhost' && typeof config.serverAddr === 'string' &&
      (config.serverAddr.includes(':') || /^[\d.]+$/.test(config.serverAddr))) config.forwarding = 'port'
  return config
}

export function normalizeHost(value) {
  const host = typeof value === 'string' ? value.trim().toLowerCase().replace(/\.$/, '') : ''
  const invalid = () => new Error('服务器地址请填写 IP 或域名，端口请单独填写')
  if (!host || /[\x00-\x20\x7f/\\?#@%]/.test(host)) throw invalid()
  let name
  try {
    const authority = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host
    const url = new URL('https://' + authority)
    if (url.port || (host.startsWith('[') && !host.endsWith(']'))) throw invalid()
    name = url.hostname
  } catch { throw invalid() }
  if (name.startsWith('[')) return name.slice(1, -1)
  if (name.length > 253 || !name.split('.').every(label => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))) throw invalid()
  if (/^[\d.]+$/.test(name) && host !== name) throw invalid()
  return name
}
