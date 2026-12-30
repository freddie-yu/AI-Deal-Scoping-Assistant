# 私有 HTTPS 部署指南

[English](deployment.md)

这是面向单一授权操作者的自托管部署，不是公网多租户 SaaS。仅使用虚构或经授权的脱敏案例。一个 Node 服务同时提供前端和 API，在持久化磁盘保存案例，可以连接本机 Ollama，不会自动调用外部云模型。

## 1. 确定部署主机

准备可信 Linux 主机或虚拟机、Node.js 24、持久化磁盘及可信 TLS 证书。应用不需要付费数据库或 API，但主机、证书、域名和模型算力需另行落实。

默认只监听回环地址。确需跨设备访问时，在经过批准的内网/VPN 中绑定私网地址，并使用防火墙限制访问来源。不要开放 Ollama 端口 11434 或数据目录。不要使用无状态 Serverless、多个应用副本或匿名公网入口。

## 2. 构建和启动

在仓库根目录运行：

```sh
npm ci
npm run build
node scripts/generate-operator-secret.mjs
```

生成的 64 个十六进制字符随机密码（256 位熵）放入密码管理器；环境文件只填输出的 SHA-256 摘要。不要自行使用弱口令，不要提交密码、摘要、TLS 私钥或案例数据。

获取与 HTTPS 地址域名/IP 匹配、客户端信任的 TLS 证书和私钥，可使用获准的企业私有 CA。不要在真实使用时关闭证书校验。

准备新的独立数据目录，磁盘需加密、持久化，Linux 目录权限为 `0700`，证书私钥和环境文件权限应仅允许服务账户读取。Windows 应配置等效 ACL；下方 systemd 示例适用于 Linux。

将 [private.env.example](../deploy/private.env.example) 复制到仓库外，填写：

| 配置 | 说明 |
|---|---|
| `APP_MODE` | `private` |
| `APP_ORIGIN` | 如 `https://deal.example.internal:3443`，须与域名及证书一致 |
| `APP_BIND` | 默认 `127.0.0.1`，仅在已批准私网需要时修改 |
| `APP_OPERATOR` | 默认 `operator` |
| `APP_PASSWORD_SHA256` | 随机密码对应的 64 个十六进制字符的摘要 |
| `DATA_DIR` | 空的持久化绝对路径，如 `/var/lib/deal-scoping` |
| `TLS_CERT_FILE`、`TLS_KEY_FILE` | PEM 证书链与私钥绝对路径 |
| `PILOT_LOCAL_MODEL` | 可选，已安装的 Ollama 模型名称 |

服务使用 HTTPS 地址中的端口，默认 443；建议使用 3443 等非特权端口。私有模式拒绝缺失配置、非 HTTPS、非指定 Host、匿名访问、跨来源或缺失 Origin 的写操作，并禁止新建演示案例。

先启动前台服务：

```sh
node --env-file=/absolute/path/private.env dist/server/server/main.js
```

在浏览器打开配置的 HTTPS 地址，用操作者名称、生成的密码登录。HTTP Basic 凭据可能被浏览器缓存，建议使用独立浏览器配置或隐私窗口；退出浏览器后关闭会话。暂未实现不同审查人的独立身份认证。

Linux 长期运行参见 [deal-scoping.service](../deploy/deal-scoping.service)。创建非特权 `deal-scoping` 系统账户，把构建产物放到 `/opt/deal-scoping`，配置和证书放到 `/etc/deal-scoping`，核对 Node 24 路径、数据目录和权限后执行：

```sh
sudo cp deploy/deal-scoping.service /etc/systemd/system/deal-scoping.service
sudo systemctl daemon-reload
sudo systemctl enable --now deal-scoping
sudo systemctl status deal-scoping
```

证书到期前更新并重启服务，定期轮换访问密码。当前方案由 Node 直接终止 TLS，无需额外反向代理。

## 3. 上线前验收

构建后运行 `node scripts/check-private.mjs`（需要 OpenSSL）。脚本使用临时证书、虚构数据验证 HTTPS 信任、匿名与跨来源拒绝、多文档裁决、生成、估算、导出哈希、存储独占、备份恢复及重启，不会使用真实客户数据。浏览器测试还验证受保护的交互及架构图渲染。

在实际主机上另行确认：证书可信、匿名不可访问、登录后 `/api/ready` 返回存储可写，虚构案例从录入到导出成功，重启后仍可读取。健康检查不等于本地模型可用或 SLA。若启用自然语言分析，在本机启动 Ollama，用新脱敏案例验证模型是否通过严格校验。AMD 免费评估接口不用于生产流量。

## 4. 备份、恢复与回滚

数据目录保存当前及前一次快照，应用层是明文 JSON，必须使用加密磁盘及获准的加密备份存储。前一次快照不是独立备份。

先正常停止服务并确认无写入进程。执行以下命令，目标目录必须不存在：

```sh
node scripts/private-backup.mjs backup /var/lib/deal-scoping /secure-backups/deal-2026-12-30
node scripts/private-backup.mjs restore /secure-backups/deal-2026-12-30 /var/lib/deal-scoping-restored
```

备份会拒绝运行中的服务，校验案例并记录 SHA-256；恢复时重新验证所有文件，不覆盖原目录。应在隔离的服务上加载恢复后的案例，验证导出回执，再批准切换。脚本不会自动加密或上传备份，需要落实异机加密备份、留存策略和恢复演练。

异常退出后独占锁 `.server.lock` 可能保留。必须先确认旧进程确实停止，保留数据和前一份快照，再移除锁，切勿删除运行中服务的锁。回滚时保留经过测试的上一版本和兼容备份，不覆盖唯一数据副本。

## 5. 正式业务使用前的边界

仍需实际主机的管理员授权、证书/防火墙/磁盘加密验证、异机备份恢复演练、实际本地模型验收、依赖安全监控、数据留存策略及真实业务方验收。多人生产需进一步实现身份认证、角色权限、案例隔离、可追责审计、事务数据库、监控告警和负载验证。合成评估不代表业务采用或服务 SLA。

未取得授权前只使用脱敏案例，不应录入真实机密客户数据。
