import { useState } from 'react'
import { Copy, Download, Server } from 'lucide-react'
import downloadFrps from './install-frps.sh?raw'
import installScript from '../../frps-server/install.sh?raw'
import configTemplate from '../../frps-server/frps.toml?raw'
import serviceUnit from '../../frps-server/frps.service?raw'
import release from '../../frps-server/release.json'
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
  const { serverPort, vhostHTTPSPort: webPort } = config
  const forwarding = config.forwarding === 'vhost' ? 'vhost' : 'port'
  const portsValid = [serverPort, webPort].every(p => Number.isInteger(p) && p > 0 && p <= 65535) && (forwarding === 'vhost' || serverPort !== webPort)
  const ports = [`bindPort = ${serverPort}`]
  if (forwarding === 'vhost') ports.push(`vhostHTTPSPort = ${webPort}`)
  const offline = [
    'tar -xzf frps-linux.tar.gz',
    `printf '%s\\n' ${ports.map(line => `'${line}'`).join(' ')} >> frps/frps.toml`,
    'sudo bash frps/install.sh',
  ].join(' &&\n')
  const files = { 'install.sh': installScript, 'frps.toml': [configTemplate.trimEnd(), ...ports].join('\n'), 'frps.service': serviceUnit }
  const online = [
    "sudo bash -s <<'MOSS_FRPS_INSTALL'",
    `version=${release.version}`, `amd64_digest=${release.linux.amd64.archive}`, `arm64_digest=${release.linux.arm64.archive}`,
    downloadFrps.trimEnd(),
    ...Object.entries(files).map(([name, contents]) => `cat > ${name} <<'MOSS_FILE'\n${contents.trimEnd()}\nMOSS_FILE`),
    'bash install.sh', 'MOSS_FRPS_INSTALL',
  ].join('\n')
  return <section className="card guide" aria-labelledby="deploy-title">
    <h2 id="deploy-title"><Server size={18}/>安装 frps</h2>
    <ol>
      <li>在云服务器控制台打开「安全组」或「防火墙」，添加两条入站 TCP 规则：<strong>{serverPort}</strong> 给本机连接，<strong>{webPort}</strong> 给浏览器访问。</li>
      <li>下载下面的安装包，用云控制台或 SFTP 上传到 Ubuntu / Debian 服务器。在服务器终端进入上传目录，运行安装命令。安装包会自动选择 amd64 或 arm64 程序。</li>
      <li>首次安装会在服务器本机生成随机 token。将终端最后一行的长密钥复制到「客户端配置」的「frps 认证密钥」。</li>
    </ol>
    <a className="kit-download" href="./frps-server/frps-linux.tar.gz" download="frps-linux.tar.gz"><Download size={16}/>下载 frps 服务端安装包</a>
    {portsValid ? <>
      <pre>{offline}</pre>
      <CopyButton key={offline} value={offline} label="复制服务器安装命令"/>
      <details><summary>直接在服务器上联网安装</summary>
        <p>服务器可访问 GitHub 时，也可以在终端粘贴下方整段命令。完成后复制最后一行密钥。</p>
        <CopyButton key={online} value={online} label="复制联网安装命令"/><pre>{online}</pre>
      </details>
    </> : <p role="alert">请在「客户端配置 → 高级设置」中检查两个公网端口。</p>}
    <details><summary>已有 frps，怎样沿用</summary>
      <p>先用 <code>sudo systemctl cat frps</code> 查看 ExecStart 中 -c 后面的配置路径。常见路径可以用 <code>sudo nano /etc/frp/frps.toml</code> 打开。核对文件顶部的端口，保留原认证密钥和其他应用使用的端口。服务端口已有客户端使用时，可以在「客户端配置 → 高级设置」改成现有值。</p>
      <pre>{ports.join('\n')}</pre>
      {(forwarding === 'port') && <p>如果已有 allowPorts，把 {webPort} 合并进原列表。若之前专门为 Moss 设置了 <code>vhostHTTPSPort = {webPort}</code>，请在该行开头加 # 注释掉。若其他站点仍用这个监听，请给本 App 选择单独的可用端口。</p>}
      <p>使用 nano 时按 Ctrl+O、回车保存，再按 Ctrl+X 退出。运行下面三行验证配置、重启服务并找到密钥。若配置位置与示例不同，请替换路径。</p>
      <pre>{`sudo frps verify -c /etc/frp/frps.toml && sudo systemctl restart frps\nsudo systemctl status frps --no-pager\nsudo awk -F'"' '/^auth\\.token *=/ {print $2}' /etc/frp/frps.toml`}</pre>
      <p>如果原配置使用 [auth] 小节，复制该小节 token 引号里的值。公网放行端口后，返回「客户端配置」并启动。</p>
    </details>
  </section>
}
