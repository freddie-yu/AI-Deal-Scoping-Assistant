# 企业内网多人部署

[English](enterprise-deployment.md) · [单人私有部署](deployment.zh-CN.md)

多人版适合一个企业内部的售前、交付与审核团队。用 PostgreSQL 保存项目及权限，不影响原本的本地版和单人私有版。

## 权限分工

| 角色 | 权限 |
|---|---|
| 所有者 Owner | 创建案例、管理成员、录入和生成、查看审计、删除案例 |
| 编辑者 Editor | 录入、分析、报告冲突、生成方案、计算估算、质量检查 |
| 审核者 Reviewer | 裁决冲突、审核需求与方案、批准范围、确认风险、导出 |
| 阅读者 Viewer | 查看已分配案例，不可修改或生成导出记录 |

管理员签发独立账号，所有启用账号可创建自己的案例；所有者指定项目成员。系统按案例校验权限，越权访问返回 404；不能通过角色切换审核自己参与编辑过的案例。裁决身份以登录账号为准，不能伪造别名。阅读者可以复制已经有权查看的内容，并非防拷贝系统。

浏览器登录使用 8 小时有效、服务器可撤销的 Secure、HttpOnly、SameSite=Strict Cookie。数据库内只保存令牌哈希。业务状态、版本及独立审计记录在同一事务提交，陈旧版本返回 409。数据库锁也协调不同服务实例的写入和 AI 分析。

## 安装与配置

1. 在可信内网主机安装 Node.js 24.x，准备 PostgreSQL 18、可信 TLS 证书、受限网络、加密磁盘和独立加密备份。不要直接暴露公网。
2. DBA 创建独立数据库、迁移管理员以及无管理权限的运行账号 `deal_runtime`。运行账号不应继承管理员角色或拥有数据库/Schema 创建权限。数据库 URL 不含 query 参数；远程连接验证 TLS 证书，可配置 `DB_CA_FILE`。只有一次性本地开发允许 `DB_LOCAL_PLAINTEXT=1`。
3. 构建、初始化 Schema 并签发账户。将管理员连接放在仓库外受保护环境文件，运行服务不接触其凭据。

```sh
git clone https://github.com/freddie-yu/AI-Deal-Scoping-Assistant.git
cd AI-Deal-Scoping-Assistant
npm ci
npm run build
node --env-file=/secure/enterprise-admin.env scripts/enterprise-admin.mjs migrate deal_runtime
node --env-file=/secure/enterprise-admin.env scripts/enterprise-admin.mjs issue alice
node --env-file=/secure/enterprise-admin.env scripts/enterprise-admin.mjs issue bob
```

CLI 密码只显示一次，请保存至批准的密码管理器并通过授权安全渠道签发。支持 `rotate USER`、`disable USER`、`enable USER`，同时撤销现有登录；离职所有者可由授权管理员运行 `transfer CASE_UUID NEW_OWNER` 转移案例（原所有者变为编辑者，按需撤销/停用）。管理员身份与人为审批应另行记录。

复制 [多人环境变量模板](../deploy/enterprise.env.example) 至仓库外，配置 HTTPS origin、证书及运行账号数据库连接。

```sh
node --env-file=/secure/enterprise.env dist/server/server/main.js
```

可使用[多人版 systemd 服务示例](../deploy/deal-scoping-enterprise.service)，不配置 JSON 数据目录。需要自由文本 AI 时单独安装 Ollama，仅绑定回环地址；默认结构化录入不需要模型或付费 API。

## 业务验收

Alice 登录创建脱敏案例，添加 Bob 为审核者。Alice 整理输入与分析，Bob 在 My cases 打开案例并裁决、审核及批准。Alice 生成方案，Bob 审核；Alice 准备估算，Bob 确认依据后再计算；运行质量门禁，Bob 确认警告并导出。所有者可查看最近 200 条审计。多人同时修改，系统拒绝陈旧版本，先刷新再操作。

## 备份恢复

使用 PostgreSQL 原生 `pg_dump -Fc` 或已批准的托管备份，并把哈希与备份存至独立加密介质。恢复到新数据库，检查案例、成员权限、审计及导出哈希，然后由管理员执行 `DELETE FROM deal.login_sessions` 使恢复的登录令牌全部失效，再切换服务连接。跨集群恢复应单独重建数据库角色及权限。正式上线前约定留存、RPO/RTO 并演练；删除案例不会自动销毁备份、历史审计或已下载文件。

## 上线边界

目前是一套单组织、多人内网生产架构候选版，不是公网 SaaS。独立账户尚未接入企业 SSO/MFA、目录同步、自助找回。后端数据库账号可访问所有案例，本版未采用独立租户 RLS 或防数据库管理员篡改的外部审计。审计保存成功的业务动作、账号和版本，不保存全文或每次读取与拒绝。外部不可变日志、数据保留及合规、安全评审、压测/容量/SLO、实际离机恢复、经过批准的真实模型和业务用户验收仍须在正式目标环境中完成。

原本本地/私有 JSON 案例不会自动迁移；请保持存储隔离。先创建新脱敏案例。若要迁移历史业务记录，应另行安排授权、验证和可审计的导入。
