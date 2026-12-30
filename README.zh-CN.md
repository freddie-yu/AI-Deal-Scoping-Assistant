# AI Deal Scoping Assistant

[English](README.md) · [生产部署指南](docs/deployment.zh-CN.md) · [模型评估记录](docs/pilot/deepseek-v2-evaluation.md) · [上线准备审计](docs/production-readiness.md)

一款面向售前和交付团队的项目范围管理工具。把分散的客户沟通记录整理成可审查的需求、解决方案、交付估算和交接文档，明确哪些是客户原话、哪些是待确认假设，以及每项决策的依据。

## 能解决什么问题

- **整理需求：** 粘贴多份文本或 Markdown，保留原文、引用与版本。
- **处理冲突：** 并列展示矛盾证据，由人工裁决，未完成审查不得批准范围。
- **规划交付：** 生成并审查 PRD、AWS 参考架构、数据与集成策略、交付工作流。
- **估算和交接：** 审查工作量、费率与产能，计算计划区间；检查变更影响和质量后导出 Markdown。

![由独立文档形成的冲突记录（合成案例）](docs/images/private-conflict.png)

## 几分钟本地运行

安装 **Node.js 24.x** 和 npm。不需要注册账户、申请 API Key 或配置云数据库。

```sh
git clone https://github.com/freddie-yu/AI-Deal-Scoping-Assistant.git
cd AI-Deal-Scoping-Assistant
npm ci
npm run build
npm start
```

打开 **http://127.0.0.1:3001**。可先选演示案例，也可在 Pilot 模式新建脱敏案例。每行输入一条带标签的需求，例如 `FR | HIGH | 运营人员复核订单异常。`，确认脱敏后分析。参见[示例输入](docs/pilot/synthetic-order-intake.txt)。

按顺序审查需求和澄清问题 → 批准范围 → 生成并接受交付物 → 计算估算 → 运行质量检查并导出。保留会话 ID，之后可继续处理。

如果希望直接分析自然语言，安装合适的本地 Ollama 模型，在本机 `127.0.0.1:11434` 启动 Ollama，并在启动应用前设置 `PILOT_LOCAL_MODEL` 为已安装的模型名。未配置模型时也可离线使用结构化输入。系统不会自动改用云端模型。

## 企业内网多人部署

多人模式使用 PostgreSQL、独立账号、案例级权限、独立审核、事务与审计。按[企业部署指南](docs/enterprise-deployment.zh-CN.md)配置；当前不等于公网 SaaS 已上线。

![企业内网多人架构](docs/images/enterprise-architecture.svg)

[查看实际审核者界面截图](docs/images/enterprise-reviewer.png)（虚构案例）。

## 私有部署

![单操作者私有部署架构](docs/images/deployment-architecture.svg)

私有 HTTPS 模式面向**可信主机上的单一授权操作者**，不是开放注册的公网服务。需要可信 TLS 证书、生成的访问凭据及独立持久化目录。

完成构建后：

```sh
node scripts/generate-operator-secret.mjs
# 将 deploy/private.env.example 复制到仓库外，填写配置。
node --env-file=/absolute/path/private.env dist/server/server/main.js
```

访问配置中的 HTTPS 地址，使用生成的密码登录。完整的 Linux 服务、证书、网络限制、本地模型、备份恢复和验收步骤见[生产部署指南](docs/deployment.zh-CN.md)。不要使用无状态 Serverless 托管，也不要让多人共用同一凭据。

**当前边界：** 单操作者、脱敏案例；尚不支持多租户，也未获真实客户机密数据上线授权。AWS 输出为参考方案，不会实际创建云资源。

## 输出与验证

![合成案例中生成的 AWS 参考架构](docs/images/private-architecture.png)

```sh
npm run typecheck
npm test
npm run build
node scripts/check-private.mjs
npx playwright install chromium
npm run test:e2e
```

私有部署验收需 OpenSSL，使用一次性证书与虚构案例，检验认证、冲突审查、估算、导出完整性和备份恢复。详见 [GitHub Actions](https://github.com/freddie-yu/AI-Deal-Scoping-Assistant/actions) 与[多文档评估](docs/pilot/multi-document-reconciliation.md)。

估算是规划区间，不是正式报价。未提供的费率和产能不会凭空补齐；人工审查不可省略。未经授权，不要录入真实机密或个人信息。
