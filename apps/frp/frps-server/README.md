# frps 服务端

适用于安装了 systemd 和 OpenSSL 的 Ubuntu / Debian。上传安装包后，在服务器运行：

```sh
tar -xzf frps-linux.tar.gz
sudo bash frps/install.sh
```

- **程序**随包提供，位于 `bin/x86_64/frps` 和 `bin/aarch64/frps`。脚本自动选择并复制到 `/usr/local/bin/frps`。
- **配置**在 `/etc/frp/frps.toml`。首次安装用 `openssl rand -hex 32` 生成 token，写入 `auth.token` 并在终端显示。已有文件保留。
- **服务文件**在 `/etc/systemd/system/frps.service`。安装后立即启动，开机自启。

```sh
sudo systemctl status frps     # 查看状态
sudo systemctl restart frps    # 修改配置后重启
sudo systemctl stop frps       # 停止
sudo systemctl start frps      # 启动
```
