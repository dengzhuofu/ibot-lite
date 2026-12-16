# iBot Lite (Enterprise Edition)

轻量化企业版 iBot，后端沿用 FastAPI + SQLAlchemy Async + PostgreSQL/pgvector 技术栈，前端使用 React 19 + TypeScript + Vite + Tailwind CSS v4，100% 沿用现有 iBot / Top Form 定制视觉与交互体系。

## 快速启动

```powershell
# 启动后端（默认端口 6173，托管 frontend/dist 静态资源）
powershell -ExecutionPolicy Bypass -File "D:\AI POC\ibot-lite\scripts\start-ibot-lite.ps1" -Port 6173

# 如需同时启动 Vite 热更新开发服务器（端口 5174）
powershell -ExecutionPolicy Bypass -File "D:\AI POC\ibot-lite\scripts\start-ibot-lite.ps1" -Port 6173 -DevFrontend

# 停止服务
powershell -ExecutionPolicy Bypass -File "D:\AI POC\ibot-lite\scripts\stop-ibot-lite.ps1"
```

## 完整企业功能模块（Phase 1 – Phase 6 全部完成）

1. **认证、权限与审计**：本地账号（`/auth/test-login`）、Topform Central SSO v2.0（`/auth`）、TOTP MFA、多设备会话管理、用户组与 RBAC、AI 使用条款门禁、登录与操作审计日志。
2. **模型网关与流式对话**：统一 OpenAI 兼容连接管理（`Sync Models`）、模型分组、自定义模型与版本历史；SSE 流式输出、Markdown/代码高亮/KaTeX 数学公式渲染、长对话上下文自动压缩、文件夹/标签/置顶/搜索/只读分享（`/s/:id`）、赞/踩反馈。
3. **知识库（RAG）与联网搜索**：PDF/Word/Excel/PPT/Markdown/TXT 解析、目录树、混合检索（向量 + BM25）、外接知识库、**4 种向量库**（`pgvector` / `Chroma` / `Milvus` / `Qdrant`）及 **Tavily / SearXNG** 双联网搜索引擎。
4. **扩展生态**：原生 Streamable HTTP **MCP Client**（支持审批标记）、在线 Python Tools/Functions、Skills、`/` Prompts 模板、用户长期记忆（Memories）与子代理编排。
5. **团队协作与自动化**：**Channels**（WebSocket 实时消息、`@iBot` 群内响应、表情回应）、**Notes**（Markdown 笔记/置顶/搜索）、**Calendar**（月视图与日程管理）、**Automations**（Cron 定时任务 + 运行日志 + 站内通知 & SMTP 邮件推送）。
6. **管理后台与可观测性**：用户/组、**Analytics**（KPI 与 14 天趋势/模型分布图表）、模型连接、系统配置中心（RAG/搜索/SMTP/Langfuse）、AI 使用条款与审计日志。
