# frps 服务端安装与代理示例

本包提供 frp v0.61.1 的 Linux amd64 和 arm64 服务端。将安装包上传至装有 systemd 和 OpenSSL 的 Ubuntu / Debian 公网服务器，执行以下命令。

```sh
tar -xzf frps-linux.tar.gz
sudo bash frps/install.sh
```

首次安装会从 `bin/x86_64/` 或 `bin/aarch64/` 选择程序并复制到 `/usr/local/bin/frps`，生成 32 字节随机 token 并写入 `/etc/frp/frps.toml`。脚本安装 `/etc/systemd/system/frps.service`，启动服务并设为开机自启。终端最后一行是 frpc 登录时需要的 token。重复安装会沿用已有配置和密钥。要给已运行的服务增加入口，可从包内模板复制对应行到 `/etc/frp/frps.toml`，取消注释后验证并重启。见 [frps.toml](frps.toml)。

```sh
sudo frps verify -c /etc/frp/frps.toml && sudo systemctl restart frps
sudo systemctl status frps     # 查看状态
sudo systemctl stop frps       # 停止
sudo systemctl start frps      # 启动
```

独立安装的默认控制端口是 `7000/TCP`。Moss 安装页会在命令中传入所选控制端口，例如 `sudo bash frps/install.sh 7072`。使用 HTTPS 虚拟主机的配置会再传入第二个端口，例如 `sudo bash frps/install.sh 7072 443`。这两个参数仅在首次生成配置时生效。所有 frpc 的 `serverPort` 都要与服务端的 `bindPort` 一致。云安全组和服务器防火墙需允许 frpc 访问此端口，再按下表放行所选业务入口。

## 有域名和只有公网 IP 怎么选

- **连接 frps**　无论选哪种代理，frpc 的 `serverAddr` 都可以填可达的公网 IP，也可以填指向它的域名，如 `frp.example.com`。此域名用于 frpc 登录。浏览器访问哪个站点由代理配置决定。
- **只有公网 IP，直接用浏览器访问**　选 `tcp`。例如公网 `6000/TCP` 转到内网 `8080`，访问 `http://203.0.113.10:6000`。内网服务若在 `8443` 提供 HTTPS，把示例的 `localPort` 改为 `8443`，即可访问 `https://203.0.113.10:6000`。浏览器要正常验证证书，证书须受信任且包含该 IP。Moss 新部署也采用 TCP 透传 HTTPS，默认业务端口是 `7073`。
- **有域名，多个站点共用 80/443**　把各站点的 A 或 AAAA 记录指向 frps 可达的公网地址。frpc 在 `customDomains` 填站点名，如 `app.example.com`。frps 用 HTTP 请求的 Host 或 TLS 握手的 SNI 匹配站点。HTTPS 示例由内网服务出示覆盖该域名的证书。已有域名也可以继续用 `tcp` 按端口访问。
- **批量分配子域名**　把 `*.sites.example.com` 解析到 frps，在 frps 启用 `subDomainHost = "sites.example.com"`。客户端的 HTTP 或 HTTPS 示例把 `customDomains` 换为 `subdomain = "app"`，访问名就是 `app.sites.example.com`。

对于明文 HTTP，也可以在 `http` 代理中填写 `customDomains = ["203.0.113.10"]`，按请求的 IP 匹配 Host。对于 HTTPS 虚拟主机，浏览器直接访问 IP 时通常不会发送站点名 SNI。没有公共 DNS 时，可以保留示例里的 `customDomains = ["app.example.com"]`，用以下命令测试按名称路由。将 IP 换成真实地址，HTTPS 命令会按域名验证证书。

```sh
curl --resolve app.example.com:80:203.0.113.10 http://app.example.com/
curl --resolve app.example.com:443:203.0.113.10 https://app.example.com/
```

## 8 种代理的配置与访问方式

下表与包内 TOML 示例一一对应。假设内网机器在 `127.0.0.1:8080` 提供 HTTP、在 `8443` 提供 HTTPS 或在 `9000` 提供 UDP 服务，使用时将 `localIP`、`localPort` 改成实际后端。

| 类型 | 内网 frpc 的代理名 | frps 需要的业务入口 | 访问端如何使用 |
| --- | --- | --- | --- |
| `tcp` | `web-tcp` | `remotePort = 6000`，放行 TCP | 打开 `http://203.0.113.10:6000` |
| `udp` | `echo-udp` | `remotePort = 6001`，放行 UDP | UDP 客户端向 `203.0.113.10:6001` 发数据报 |
| `http` | `web-http` | `vhostHTTPPort = 80`，放行 TCP | 打开 `http://app.example.com` |
| `https` | `web-https` | `vhostHTTPSPort = 443`，放行 TCP | 打开 `https://app.example.com` |
| `tcpmux` | `web-mux` | `tcpmuxHTTPConnectPort = 1337`，放行 TCP | 通过 HTTP CONNECT 指定目标名 `catalog`，命令见下方 |
| `stcp` | `private-web` | 复用控制连接所在端口 | 启动 `visit-private-web`，打开 `http://127.0.0.1:18080` |
| `sudp` | `private-udp` | 复用控制连接所在端口 | 启动 `visit-private-udp`，向 `127.0.0.1:19000` 发 UDP 数据报 |
| `xtcp` | `p2p-web` | frps 通过控制端口协调两端打洞 | 启动 `visit-p2p-web`，打开 `http://127.0.0.1:18081` |

`tcp` 和 `udp` 的 `remotePort` 写在内网端 frpc 上，代理注册后由 frps 监听。如果 frps 已设置 `allowPorts`，把所需的 `remotePort` 加入允许列表。对于 `tcpmux`，`catalog` 只需与 `customDomains` 一致，无需公共 DNS 记录。用 curl 访问示例中的 HTTP 后端可执行以下命令。

```sh
curl --proxytunnel --proxy http://203.0.113.10:1337 http://catalog/
```

### 启动内网端和访问端

1. 在内网服务所在机器上准备同版本的 frpc，把 [frpc.example.toml](frpc.example.toml) 复制为 `frpc.toml`，填入真实的 `serverAddr`、`serverPort` 和安装时输出的 `auth.token`。将 `start` 设为要运行的代理名，例如 `start = ["web-http", "web-https"]`。默认只运行 `web-tcp`。
2. 对于 `stcp`、`sudp`、`xtcp`，还要在访问机器上准备 frpc，把 [frpc-visitor.example.toml](frpc-visitor.example.toml) 复制为该机的 `frpc.toml`，填写相同的服务器连接信息。在两端为所选代理填写同一个随机 `secretKey`，与 frps 登录 token 分开。访问端的 `start` 填表中对应的 visitor 名。比如两端分别选 `private-web`、`visit-private-web`，访问者即可通过自己的回环地址连接。
3. 在配置好的每台 frpc 机器上执行以下命令。XTCP 还要求两端能访问 STUN 服务，且网络允许 UDP 打洞。打洞成功后数据在两端直连。若 NAT 环境无法建立直连，可改选 STCP 由 frps 中转。

```sh
frpc verify -c ./frpc.toml && frpc -c ./frpc.toml
```

官方参考：[代理类型与字段](https://gofrp.org/zh-cn/docs/reference/proxy/) · [服务端配置](https://gofrp.org/zh-cn/docs/reference/server-configures/) · [访问者配置](https://gofrp.org/zh-cn/docs/reference/visitor/) · [v0.61.1 配置样例](https://github.com/fatedier/frp/tree/v0.61.1/conf)
