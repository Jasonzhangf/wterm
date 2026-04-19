# MEMORY — Long-Term Memory

## Project Overview

- 项目目标：Android 终端应用，Capacitor + @wterm/react
- 手机端定位：纯 client
- 服务端定位：本地 Mac/PC 的 tmux → WebSocket 桥接

## Key Decisions

- [2026-04-18] 先把流程真源拆成 spec / architecture / dev-workflow / task / CACHE / MEMORY / evidence
- [2026-04-18] skill 只承载跨任务可复用的动作、门禁、反模式
- [2026-04-18] runtime 改动必须走 build + sync + 安装态验证
- [2026-04-18] 本地开发入口遵循仓库 portless 规则，使用命令输出的 `*.localhost` 地址，不写死端口
- [2026-04-18] workspace 需要显式包含 `docs/decisions/` 与 `scripts/`，让流程与脚手架同层可见
- [2026-04-18] `note.md` 定位为 agent 私有工作笔记，不是项目真源；完成证据最低标准为截图、命令输出、APK 路径、必要时 logcat
- [2026-04-18] UI 实现前先冻结主参考图/次参考图；移动端结构优先级高于网页式临时布局
- [2026-04-18] connection 主线采用 `Sessions/Connections` 列表 + `Connection Properties` 五段式表单 + 终端预览卡片 + FAB 新建入口，不走网页式 host list 方案
- [2026-04-18] 页面级实现要先落 `docs/ui-slices.md`，把 App Shell、Connections、Properties、Terminal 分层，再进入代码
- [2026-04-18] 新实现 epic 使用 Beads `mobile-13`：三页式 mobile connection / terminal 架构；旧 open epic 已清理
- [2026-04-18] Connections 卡片的 preview 区不能在无 preview 时回退到 subtitle；否则会把同一连接摘要显示两次。无 preview 时应留空或改成独立占位文案。
- [2026-04-19] mobile 终端主链已从 SSH bridge 切到 tmux bridge：host/port 表示 bridge 地址，username 临时承载 tmux session 名
- [2026-04-19] Android WebView 若需要连 `ws://` 本地 bridge，不能继续使用 `androidScheme=https`；必须切到 `http` 并允许 cleartext，否则会被 secure-context / mixed-content 规则拦住
- [2026-04-19] Android 构建依赖 JDK 21；若本机装了 Homebrew `openjdk@21`，构建脚本应自动探测并导出 `JAVA_HOME`
- [2026-04-19] 连接模型不能把 server 与 tmux session 混成单一概念；必须显式支持：不同 server 上不同 session、同 server 上不同 session、必要时同 session 多客户端 attach
- [2026-04-19] 连接/会话真源要拆成 `bridgeHost + bridgePort + sessionName`，tab/卡片/终端标题必须同时展示 server 与 tmux session，避免“一个 host 字段兼做两层语义”
- [2026-04-19] 服务器启动入口要收敛成一个 daemon CLI，默认监听地址/端口由统一配置决定（当前 `0.0.0.0:3333`）；不要在验证过程中散落多个临时端口和多余 tmux session
- [2026-04-19] `bridgePort` / daemon port / daemon tmux session 名需要共用单一配置真源（当前 `src/lib/mobile-config.ts`）；UI、server、shell script、tests 不要各自写默认端口
- [2026-04-19] `New connection` 不能直接落空表单；应先进入统一 session picker：历史连接优先、tmux sessions 次之、clean session 最后。tmux 列表至少支持 list/create/rename/kill；terminal 顶部 `+` 长按复用同一个 picker 做 quick new tab
- [2026-04-19] session picker 顶部必须支持手动输入 Tailscale IP / tailnet host，并在输入后立即尝试列 tmux sessions；Tailscale 目标在 remembered servers / history 中优先展示
- [2026-04-19] tmux session 需要支持 multi-select，一次直接打开多个 tabs；适用于 New connection 与 quick-tab picker
- [2026-04-19] daemon / connection 鉴权真源使用共享 token：server 读 `WTERM_MOBILE_AUTH_TOKEN`，client 从 remembered target / host `authToken` 透传到 websocket query
- [2026-04-19] session picker 的多选不能只靠整行高亮，必须给明确 checkbox；输入 IP 后要显式展示 bridge 测试/刷新状态、最后刷新时间和自动轮询说明，否则用户无法判断 tmux 列表是否已实时刷新
- [2026-04-19] terminal 若通过 DOM prepend 新增 scrollback 行，在“用户已离开底部”场景必须同步修正 scrollTop 锚点；否则继续输出后再回滚会出现 buffer 丢失/跳页错觉
- [2026-04-19] mobile 端不要额外开启本地 blink cursor；应只消费 bridge/buffer 提供的 cursor 位置，避免布局和字体变化时 cursor 视觉错位
- [2026-04-19] 若 terminal cursor 要忠实镜像 tmux，remote `CellData` 必须带 `width(0 continuation / 1 single / 2 double)`；client 只能按远程 cell truth 渲染，不能再按本地字符宽度猜 cursor 位置
- [2026-04-19] 多 tab terminal 不能只保留一个 active TerminalView 再靠 `outputHistory` 重放；每个 session 必须常驻自己的本地 terminal buffer，否则 tab 切换会丢 tmux 当前输入态并引发 cursor 错位
- [2026-04-19] terminal 持久化缓存不能只拼 raw output chunk；需要从本地 terminal buffer 抽取按行快照（scrollback + 当前 grid），这样不同排版/刷新路径才不会错乱
- [2026-04-19] Android 输入法真源应切到原生 `EditText` anchor：TerminalView 不再在 Android 主动 focus DOM textarea，键盘按钮只触发原生 IME；否则 WebView/textarea 会和原生输入连接抢焦点，导致输入法弹出后又被取消
- [2026-04-19] Android 上“上下滑一下整页 reload”要双层封口：前端 `html/body/#root` 关闭 body scroll + overscroll，原生 `MainActivity` 再把 Capacitor WebView `OVER_SCROLL_NEVER`；只靠 CSS 容易漏掉 WebView 级回弹/下拉刷新

## Patterns & Learnings

- 先定真源，再写代码，能减少反复返工
- 证据和任务分开，能避免“完成感”替代验证
- skill 应该像门禁，不像日志
- mobile 项目先冻结流程真源，再进入实现，能防止浏览器通过但 APK 未闭环的反复问题
- UI 任务先对齐信息结构与交互结构，再做视觉细节，能减少返工
- connection 入口、编辑页、终端页要拆成三条 UI 主线分别落地，避免“一个页面兼做所有事”的混乱结构
- 页面级重构时，优先把当前组件拆到 page/component ownership，再补功能细节
- 卡片上半区和下半区不能复用同一句摘要；preview 缺失时必须单独处理，否则会制造“重复显示”的错觉
- tmux bridge 输入闭环可用 `cat -v` 做最小真相验证：方向键应显示 `^[[A` 类序列，Esc 显示 `^[`，自定义组合键显示对应控制字符/文本
- daemon CLI 重启验证不能只看 `tmux has-session` / `daemon status`；还要补 `nc` 或实际 WebSocket probe，确认 socket 已真正开始监听
- scrollback 若依赖 DOM prepend/trim 历史行，必须在非底部阅读状态保 scrollTop 锚点，否则终端持续输出时会破坏回滚阅读体验
- cursor 文本切分必须按 cell/code point，而不是按 UTF-16 code unit；否则 emoji/astral 字符会把 cursor 切裂
- 多 tab terminal 的恢复真源应该是“每 tab 常驻 buffer + 本地按行 snapshot”，不是“切 tab 后 clear 再 replay 历史字符串”
- Android 软键盘问题优先排查“谁在抢 input focus”：先看 WebView / DOM textarea / native EditText 三者谁持有焦点，再决定是否改插件；只加 `showSoftInput()` 而不切断 DOM focus 往往无效
- Android WebView 的整页回弹不要只在终端容器上修；要把 body/root/WebView 三层都关掉，把滚动权限只留给 terminal buffer 容器
