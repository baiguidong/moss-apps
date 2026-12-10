import { useState } from 'react'
import { Copy, Download } from 'lucide-react'
import type { TunnelConfig } from '../lib'

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState('')
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setResult('已复制')
    } catch {
      const field = document.createElement('textarea')
      field.value = value
      field.style.cssText = 'position:fixed;opacity:0'
      document.body.append(field)
      field.select()
      try {
        setResult(document.execCommand('copy') ? '已复制' : '请选中文字手动复制')
      } catch { setResult('请选中文字手动复制') }
      finally { field.remove() }
    }
  }
  return <span className="copy-action"><button onClick={() => void copy()}><Copy size={15}/>{label}</button><small role="status">{result}</small></span>
}

export function ServerGuide({ config }: { config: TunnelConfig }) {
  const { serverPort, vhostHTTPSPort, forwarding } = config
  const ports = forwarding === 'vhost' ? [serverPort, vhostHTTPSPort] : [serverPort]
  const valid = ports.every(port => Number.isInteger(port) && port > 0 && port <= 65535)
  const command = `tar -xzf frps-linux.tar.gz && sudo bash frps/install.sh ${ports.join(' ')}`
  return <section className="card guide" aria-label="服务端安装">
    <a className="kit-download" href="./frps-server/frps-linux.tar.gz" download="frps-linux.tar.gz"><Download size={16}/>下载服务端安装包</a>
    <p>将安装包上传到 Ubuntu / Debian 服务器，在上传目录执行以下命令。</p>
    {valid ? <>
      <pre><code>{command}</code></pre>
      <CopyButton key={command} value={command} label="复制安装命令"/>
    </> : <p role="alert">请在「客户端配置」中填写有效的服务端口。</p>}
  </section>
}
