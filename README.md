# AI Router Hub

在同一个输入框中使用 ChatGPT、Claude、Gemini、Grok 等网页模型，或通过 API 接入 DeepSeek、通义千问和 MiniMax。仓库提供 Chrome 扩展 v1.7.1 源码，Windows 客户端可直接下载。

## Windows 客户端下载

**[下载安装版](https://github.com/yueyingcanying/ai-router-hub/releases/download/desktop-v2.0.0-alpha.1/AI-Router-Hub-2.0.0-alpha.1-win-x64-Setup.exe)** · [下载单文件便携版](https://github.com/yueyingcanying/ai-router-hub/releases/download/desktop-v2.0.0-alpha.1/AI-Router-Hub-2.0.0-alpha.1-win-x64-Portable.exe) · [版本说明与 SHA-256 校验值](https://github.com/yueyingcanying/ai-router-hub/releases/tag/desktop-v2.0.0-alpha.1)

Windows x64 · 2.0.0 Alpha 1 预发布版 · 尚未签名

客户端通过历史分页和流式输出限频减少长对话的渲染开销。已内置 Python 本地服务，首次使用需分别登录各模型平台。真实账号兼容性仍待验证。

使用 Chrome 扩展请参阅[安装步骤](#安装)。

## Notion 项目与每日工作日志（v1.7.1）

1. 给内部集成授予读取内容权限，在各项目首页添加连接。需要追加每日日志时再授予插入内容权限。
2. 重新加载 Chrome 扩展并重开工作台。在设置第 6 项填令牌，项目首页可每行填一个链接，不限三个。留空时用 Notion 搜索列出集成可访问的页面。搜索可能有索引延迟，找不到的项目可直接粘贴首页链接。默认勾选加密保存。保存后通过 Windows 本地桥接使用当前用户的 DPAPI 加密，密文存在当前 Chrome 配置文件的扩展本地存储中。重新打开时自动解锁，令牌栏留空不会覆盖原值。更换令牌时填写新值再保存。点击「忘记令牌」可移除本地密文，不会撤销 Notion 端授权。若仅本次使用，首次填写时取消勾选。
3. 打开 Notion 开关，手动选择项目。每次选择或刷新都重新获取项目首页、子页、嵌套内容和内嵌数据库的可访问记录。逐页在本地提取标题、目标、进度、风险、验收条件、编号和复选框计数。较大的项目需要等待读取。使用主项目下拉框指定日志归属，添加关联项目后可点击项目旁的 × 移除。切换、增减项目均保留当前聊天和历史消息。关联项目只读，只有主项目的日志页参与交接。专用日志页不会单独列出。列表中同时发现日志页和其上级首页时，首页会标为「含工作日志」。右下角的设置按钮可收起或展开模型、风格、本地目录和 Notion 项目，收起后当前选择仍生效。
4. 展开输入框上方的预览检查将分享的内容。提问时所选模型（含自动路由）收到所选项目的摘要、目录和未汇总记录，可用 notion_read 按页码和关键词核对正文。没有额外的模型收到整个项目。摘要是选取的片段，非全文，未授权内容、外部链接、附件、同步引用及部分属性可能未覆盖。扫描请求失败时暂停发送。同一选择期间使用当前快照，Notion 外部修改后点“刷新摘要”，项目列表变化后点“更新列表”。
5. 在项目首页下使用唯一的直属子页「10｜AI 每日工作日志」。notion_log 在该页末尾追加一个未勾选的顶层复选框。API 模型自动追加，网页模型需确认。接入测试只验证连接，发送前仍须开启 Notion 并选择项目。自动生成时间、模型和日志编号，参数为 task_id、status、summary、files、evidence、issues、next_step。同一天相同内容重试会检查重复。日志页缺失时只读，重名或读取失败时暂停，Plan 禁止写入。所有正式页面只允许读取。读取片段会进入本地会话历史，关闭开关不会撤销已有历史。
6. 每次主动提问前，Hub 核对日志页全部顶层复选框。未勾选记录跨天保留。小洞核对证据并更新正式页面后，需勾选对应记录。勾选表示已汇总，不代表任务通过验收。勾选集合变化时重新生成项目摘要。小洞的调度和权限由其自身配置管理。

一个 Chrome 扩展：把多家 AI 汇到一个输入框里，共享同一个本地工作区。

- **网页端**：ChatGPT、Claude、Gemini、Grok（用你已登录的后台标签页，DOM 适配器驱动）
- **API 端**：DeepSeek、通义千问、MiniMax-M4（OpenAI 兼容接口，默认走千问 MaaS）
- **Auto 路由**：按问题类型（代码 / 推理 / 长文本 / 中文写作 / 通用）自动选家，优先级可改

## 共享工作区

点击「目录」展开目录管理，逐个添加本地文件夹，可设为默认或移除。Native Host 记住已选目录。HTTP 模式启动时可重复传入 --workspace，修改服务端清单后点「刷新授权目录」。本地调用可指定 workspace 字段，例如 {"tool":"read_file","workspace":"W2","path":"README.md"}。默认使用 W1。一次补丁只对应一个根目录，跨目录操作使用 batch_tools 分别指定。命令以对应目录为起点。

任务和进度以 Notion 为准。Agent 按需读取本地目录和文件，不再自动附带工作区简报或项目规范。不创建 `.ai-router`、STATE.md 或 LOG.md。设置第 7 项可查看当前 Chrome 配置文件的扩展本地日志，最近 1000 条写操作及命令执行结果按时间倒序显示。日志独立于会话，不发送给模型。新版命令记录只保留命令名，不含参数。卸载扩展会清除本地数据。

## 批量执行

本地 Agent 可在一次回复中提交多个步骤。例如下列调用只回传一轮结果。

```json
{"tool":"batch_tools","calls":[{"tool":"apply_patch","changes":[{"path":"src/a.txt","target":"旧值","replacement":"新值"},{"path":"src/b.txt","content":"新文件"}]},{"tool":"run_command","command":"npm test","session":"dev"}]}
```

- 连续的文件和目录读取最多六路并行。其他步骤依次执行，待确认时暂停。拒绝、工具异常或非零退出码会跳过后续步骤。已完成的步骤不会因后续测试失败而撤销。
- `apply_patch` 默认每批补丁单独确认一次，精确匹配唯一原文或新建文件。先校验所有变更，再逐文件替换。提交异常时尝试回滚，不保证断电恢复。
- Windows 的 `run_command` 可用 `session` 指定会话名（1–32 位英文、数字、短横线或下划线）。按工作区和对话隔离，复用 CMD 的目录与环境，默认每次需确认。使用批处理语法，非交互，闲置 15 分钟、桥接重启、超时或退出后会话失效。未指定时仍为独立命令。
- 进度栏分别显示模型和工具累计用时。

本地 Agent 模式下的工具权限如下。

| 工具 | 说明 | 确认 |
|---|---|---|
| `list_dir` / `read_file` | 列目录、读文件 | 自动 |
| `write_file` / `edit_file` / `delete_file` / `apply_patch` | 写、改、删文件和应用补丁 | 默认需确认，Persistent 自动执行 |
| `run_command` | 执行命令 | 默认仅自动执行 Windows 白名单只读查询，Persistent 自动执行所有命令 |
| `web_search` / `fetch_url` | 联网搜索、抓网页正文 | 自动（疑似密钥外发、读文件后抓陌生 URL 需确认） |

在输入框「联网」旁打开 **∞ Persistent** 会同时开启 Agent，从下一次发送起自动确认本地操作，包括删除文件和复用 CMD 会话。开关默认关闭，状态跨会话保存。终端命令拥有本地桥接进程的权限，可能影响工作区外的文件，仅在可信任务中开启。Plan 仍只读，批准计划后才开始自动执行。联网与 Notion 的确认规则保持不变。

Persistent 和普通模式均不限制工具调用总轮数。Persistent 下同一调用连续失败 5 次会暂停。模型只预告下一步时最多连续提醒 2 次。关闭开关会撤销后续自动确认，点击「停止」可阻止后续步骤，已启动的命令可能继续运行。

联网工具在扩展内直接发请求（继承 Chrome 代理设置）：输入区「联网」开关开启时所有模型可用，Agent/Plan 模式下 API 模型默认可用、网页端模型用站点自带搜索。搜索源顺序可在设置里切换自动 / 代理优先 / 直连优先，填 Tavily Key 时优先走 Tavily。请求不带 cookie，只抓 https 公网地址，网页内容按不可信数据处理。

## 界面

- 输入区即控制台：模型、回答风格、工作区选择收在输入框上方的可收起选项区，Agent / Plan / 联网开关在输入框旁，顶栏只留侧栏与工具栏入口。
- 外观主题：跟随系统 / 浅色 / 深色，设置里切换。
- 小窗与全屏：可把当前对话移到独立小窗（隐藏地址栏与标签栏）或全屏；小窗状态下网页端模型仍在普通窗口打开标签页，不挤进小窗。
- 输入高亮：输入框镜像层实时高亮文件名引用与 shell 命令（命令词表含多词子命令，覆盖 PowerShell / CMD 语法，未知命令保持原样）。

## Token 与缓存

- 网页端同家连续对话复用标签页上下文。
- 网页端工具回传跳过工作区简报、会话摘要和系统提示。网页和 API 的工具反馈每批最多 4000 字符，单个命令正文含退出码最多 900 字符，其他工具正文最多 1200 字符。长日志优先显示错误和测试结论，长源码输出优先显示定义。摘要会省略细节。
- 读文件工具直接发送文本片段，不再自动附上整份文件。根据提示用同一路径和返回的 `start` 续读（仍受本地桥接前 60000 字符限制）。网页正文同样可以用 `start` 续读。手动添加的附件不受影响。
- API 端无状态，每轮带全部上下文，但界面只显示最新一条、旧上下文折叠隐藏。
- 每条 API 回复旁显示用量：输入 / 缓存命中 / 输出 token。

## 本地桥接

扩展通过两种方式访问本地文件：

1. **Native Messaging**（推荐）：`bridge/native_host.py`，Chrome 直接拉起。
2. **HTTP Bridge**：`bridge/bridge.py`，监听 `127.0.0.1`，Bearer token 鉴权。

桥接限制工具参数和操作类型，文件工具检查受保护路径、路径穿越、符号链接和备用数据流，并保护旧版日志免被改写。命令需由扩展授权，stdin 置空。

## 安装

1. Chrome 打开 `chrome://extensions`，开启开发者模式，「加载已解压的扩展程序」选本目录。
2. 在项目根目录打开 PowerShell，运行以下命令安装 Native Host。将占位符替换为实际扩展 ID。
   `powershell -ExecutionPolicy Bypass -File bridge\install_native_host.ps1 -ExtensionId <你的扩展ID>`
   脚本会为当前用户生成启动脚本、桥接配置与注册表项。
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
- 只有 Notion 令牌使用上述加密功能。解密依赖本机当前 Windows 账户和 Native Host，即使选择 HTTP 文件桥接也需要安装 Native Host 才能记住令牌。同一账户下的程序仍可能访问解密后的信息。
- 模型 API Key 与对话历史明文存于 `chrome.storage.local`。
- `run_command` 在关闭 Persistent 时，自动执行的范围限于简单的 Windows CMD 内置查询，如 `dir /b`、`type README.md`、`echo ok`、`cd`、`chdir`、`ver`、`vol`、`date /t` 和 `time /t`。重定向、管道、命令串联、变量展开、外部程序和脚本仍需确认。命令通过 shell 运行，不受文件工具的路径沙箱约束。

## 版本

v1.3.1（2026-12-18）：Markdown 渲染抽为独立模块；网页端回复自动清除站点自带提示文案；ChatGPT 适配器适配新版附件轮（不回传用户工具结果）；新增 chatgpt / web-reply 单元测试。

v1.3.0（2026-12-18）：输入区重设计（模型/风格/工作区移入输入框选项区、开关下沉）、外观主题（跟随系统/浅色/深色）、小窗与全屏模式、输入框文件名引用与 shell 命令高亮（附单元测试）。

v1.2.8（2026-12-15）：联网工具 web_search / fetch_url（搜索源自动/代理/直连三档、Tavily 可选、会话污点标记、Markdown 表格渲染）。

v1.2.7（2026-12-14）：经 Claude Opus 5.5 三轮安全审查后修复工具越权、受保护路径、命令通道等问题；简报 Snapshot+Delta 与缓存用量显示；接入 MiniMax-M4。
