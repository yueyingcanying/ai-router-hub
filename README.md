# AI Router Hub

一个 Chrome 扩展：把多家 AI 汇到一个输入框里，共享同一个本地工作区。

- **网页端**：ChatGPT、Claude、Gemini、Grok（用你已登录的后台标签页，DOM 适配器驱动）
- **API 端**：DeepSeek、通义千问、MiniMax-M4（OpenAI 兼容接口，默认走千问 MaaS）
- **Auto 路由**：按问题类型（代码 / 推理 / 长文本 / 中文写作 / 通用）自动选家，优先级可改

## 共享工作区

所有 AI 看到的是同一份工作区简报：路径、目录树、最近改动的文件、`.ai-router/STATE.md`（目标 / 已完成 / 待办 / 决策，AI 自己维护的交接单）和 `.ai-router/LOG.md`（扩展自动记录的操作流水，AI 不可改写）。换一家 AI 接手时自动附交接说明；换回来只补它离开期间其他 AI 的进展。

本地 Agent 模式下，模型可以调用工具读写工作区文件、执行命令（多轮工具循环）：

| 工具 | 说明 | 确认 |
|---|---|---|
| `list_dir` / `read_file` | 列目录、读文件 | 自动 |
| `write_file` / `edit_file` | 写、改文件 | 需确认（可开自动批准；受保护路径如 `.git/`、`package.json` 永远需确认） |
| `delete_file` / `run_command` | 删文件、执行命令 | 永远需确认 |
| `web_search` / `fetch_url` | 联网搜索、抓网页正文 | 自动（疑似密钥外发、读文件后抓陌生 URL 需确认） |

Plan 模式只允许只读工具，先出计划、批准后再执行。

联网工具在扩展内直接发请求（继承 Chrome 代理设置）：输入区「联网」开关开启时所有模型可用，Agent/Plan 模式下 API 模型默认可用、网页端模型用站点自带搜索。搜索源顺序可在设置里切换自动 / 代理优先 / 直连优先，填 Tavily Key 时优先走 Tavily。安全边界：请求不带 cookie、只抓 https 公网地址、网页内容按不可信数据处理；会话摄入网页内容后，所有写/删/命令一律人工确认。

## 界面

- 输入区即控制台：模型、回答风格、工作区选择收在输入框上方的可收起选项区，Agent / Plan / 联网开关在输入框旁，顶栏只留侧栏与工具栏入口。
- 外观主题：跟随系统 / 浅色 / 深色，设置里切换。
- 小窗与全屏：可把当前对话移到独立小窗（隐藏地址栏与标签栏）或全屏；小窗状态下网页端模型仍在普通窗口打开标签页，不挤进小窗。
- 输入高亮：输入框镜像层实时高亮文件名引用与 shell 命令（命令词表含多词子命令，覆盖 PowerShell / CMD 语法，未知命令保持原样）。

## Token 与缓存

- 网页端同家连续对话只发新问题（标签页自带上下文），简报按哈希去重。
- API 端无状态，每轮带全部上下文，但界面只显示最新一条、旧上下文折叠隐藏。
- 简报采用 **Snapshot + Delta**：全量快照固定在消息前缀（吃服务端上下文缓存），之后每轮只发与快照相比的变化行，旧行标 `[已作废]`；变化攒到快照三成时自动换新快照。
- 每条 API 回复旁显示用量：输入 / 缓存命中 / 输出 token。

## 本地桥接

扩展通过两种方式访问本地文件：

1. **Native Messaging**（推荐）：`bridge/native_host.py`，Chrome 直接拉起。
2. **HTTP Bridge**：`bridge/bridge.py`，监听 `127.0.0.1`，Bearer token 鉴权。

安全边界：工具参数白名单（模型无法借 `action` 字段越权）、工具通道 action 白名单、受保护路径需确认、`.ai-router/LOG.md` 禁止手动改写、命令执行强制用户确认且 stdin 置空、路径穿越与符号链接/备用数据流绕过均被拦截。

## 安装

1. Chrome 打开 `chrome://extensions`，开启开发者模式，「加载已解压的扩展程序」选本目录。
2. 安装 Native Host：以管理员身份运行
   `powershell -ExecutionPolicy Bypass -File bridge\install_native_host.ps1 -ExtensionId <你的扩展ID>`
   （脚本会按当前目录生成 `native_host.bat` 与注册表项；仓库里的 `.bat`/`.json` 是作者机器的示例路径。）
3. 打开扩展，在设置里填 API Key（DeepSeek / 千问 / MiniMax 可共用同一把千问 MaaS Key），选择工作区文件夹。

建议把工作区放在多个工具都能访问的共享目录里，这样扩展里的 AI、桌面 Agent 和你自己看的是同一份文件。

## 结构

```
app.html / app.js / app.css   扩展主界面
background.js                 后台：标签页调度、消息来源校验
adapters/                     各网页端 DOM 适配器（common 为共享逻辑）
api-client.js                 OpenAI 兼容 API 流式调用 + usage 解析
bridge-client.js              工具解析（容错弯引号）、参数白名单、桥接调用
web-tools.js                  联网搜索 / 网页抓取（搜索源切换、SSRF 防护、熔断缓存）
markdown.js                   Markdown 渲染（表格/代码块/文件引用与 shell 高亮）
web-reply.js                  网页端回复清洗（去掉站点自带提示文案）
file-references.js            输入框文件名引用识别与装饰
shell-highlight.js            输入框 shell 命令高亮（PowerShell / CMD）
shell-commands.js             shell 命令词表（仅显示用，不授权执行）
tests/                        node --test 单元测试
router.js                     Auto 路由分类与优先级
personas.js                   人设预设
bridge/                       Native Host / HTTP Bridge（Python）
```

## 已知限制

- 网页端适配器依赖各站 DOM 结构，站点改版可能失效。
- API Key 与对话历史明文存于 `chrome.storage.local`。
- `run_command` 经 shell 执行，确认卡片是主要防线，批准前请看清命令。

## 版本

v1.3.1（2026-12-18）：Markdown 渲染抽为独立模块；网页端回复自动清除站点自带提示文案；ChatGPT 适配器适配新版附件轮（不回传用户工具结果）；新增 chatgpt / web-reply 单元测试。

v1.3.0（2026-12-18）：输入区重设计（模型/风格/工作区移入输入框选项区、开关下沉）、外观主题（跟随系统/浅色/深色）、小窗与全屏模式、输入框文件名引用与 shell 命令高亮（附单元测试）。

v1.2.8（2026-12-15）：联网工具 web_search / fetch_url（搜索源自动/代理/直连三档、Tavily 可选、会话污点标记、Markdown 表格渲染）。

v1.2.7（2026-12-14）：经 Claude Opus 5.5 三轮安全审查后修复工具越权、受保护路径、命令通道等问题；简报 Snapshot+Delta 与缓存用量显示；接入 MiniMax-M4。
