# wterm-mobile Task Board

## Epic-001 基础真源冻结

- [x] T1 拆分 spec / architecture / dev-workflow
- [x] T2 建立 task / CACHE / MEMORY 真源
- [x] T3 建立 evidence 目录约定
- [x] T4 将 skill 切到新文档结构
- [x] T5 建立 scripts / decisions 基础脚手架

## Epic-002 运行态主链路

### 对应 Beads Epic

- `mobile-13`: 实现三页式 mobile connection / terminal 架构，并切到 tmux bridge 主链

- [x] T1 冻结 `Connections` / `Sessions` 页结构（顶部栏 / 卡片 / 预览 / FAB）
- [x] T2 冻结 `Connection Properties` 页结构（General / Tmux Session / Connection / Terminal / Appearance）
- [x] T3 冻结终端页结构（顶部连接栏 / 终端区 / 底部快捷栏）
- [ ] T4 解决 Android safe-area / 顶部交互区
- [ ] T5 修正主机新增闭环（入口 / 表单 / 保存 / 卡片回显）
- [ ] T6 修正 session / websocket / tmux bridge 闭环
- [ ] T7 真机安装态验证

### Epic-002 切片顺序

- [ ] S-A1 App Shell 拆页
- [x] S-A2 定义 page state
- [x] S-B1 Connections 结构页
- [x] S-C1 Properties 结构页
- [x] S-D1 Terminal 结构页
- [ ] S-C2 迁移 HostForm 字段到 Properties
- [x] S-C3 Properties ↔ Connections 往返
- [x] S-B2 host 数据接到 card list
- [ ] S-E1 safe-area closeout
- [ ] S-E2 host create/save closeout
- [x] S-B3 card -> terminal
- [ ] S-D2 扩展键盘层
- [ ] S-D3 session 状态接到 terminal header
- [ ] S-E3 websocket/session closeout
- [ ] S-E4 真机 closeout
- [ ] S-E5 多 server / 多 tmux session tab 闭环（不同 server 不同 session、同 server 不同 session、同 session 多客户端 attach）
- [x] S-E6 daemon CLI 配置化端口 + 服务器记忆/自动 session 列表闭环
- [ ] S-E7 New connection / quick tab 统一 session picker（历史连接优先 + tmux list + CRUD + clean session）
- [ ] S-E8 Tailscale IP 优先 + daemon auth token + tmux multi-select tabs

## Epic-003 后续功能

- [ ] WebDAV 同步
- [ ] 后台保活完善
- [ ] 快捷键盘与快捷栏
- [ ] 悬浮球预输入编辑器（输入框 / 快捷列表 / 剪贴板 / 发送 / 加入）
- [ ] Tab 长按重排、双击重命名
- [ ] 响应式排版分层（手机 / 平板 / 折叠屏 / 分屏 / 多 active tab）

## 当前状态

- 2026-04-20 当前切片：Connections 页按 server IP 聚合，支持 group 长按展开、多选 session、跨 group 同时打开
- 基础流程已开始冻结
- 业务实现暂停在“先定真源”阶段
- 进入下一步前先确认文档结构和 skill 口径一致
- UI 参考图已审阅，下一步按 `Connections/Sessions`、`Connection Properties`、终端页三条主线切片
- 页面级切片与文件 ownership 已冻结到 `docs/ui-slices.md`
- Web 结构证据已补齐：Connections / Connection Properties / Terminal 三页截图与 build/type-check 日志已入 `evidence/2026-04-18-mobile-13-shell/`
- `ConnectionCard` 的无 preview 重复显示问题已修正，并补充到 skill / MEMORY / CACHE
- 2026-04-19 已完成 tmux bridge 浏览器 HTTP 入口验证：中文/ANSI 渲染、方向键、Esc、自定义快捷输入都已通过 `cat -v` 闭环
- 2026-04-19 Android 构建闭环已恢复：`build:android` 现在自动探测 Homebrew `openjdk@21`
- 2026-04-19 新需求冻结：tab 体系必须支持“不同 server 上不同 tmux session”以及“同一个 server 上不同 tmux session”
- 2026-04-19 连接模型已开始显式拆分为 `bridgeHost / bridgePort / sessionName`，用于区分 server 与 tmux session
- 2026-04-19 新要求冻结：服务器启动入口统一为本地后台 daemon CLI，默认端口由统一配置决定（当前 `3333`）
- 2026-04-19 已建立 `src/lib/mobile-config.ts` 作为 bridge/daemon 端口真源；server、UI、tests、shell script 共用该配置
- 2026-04-19 已完成 daemon per-session mirror 重构并做 ws smoke 验证：`wterm-verify-a` / `wterm-verify-b` 两个 tmux session 可分别取回 scrollback，A session 重连后可继续看到后续输出
- 2026-04-19 新规则开始落地：New connection 先进入统一 session picker，优先显示历史连接 + 当前 tmux sessions，并支持 create/rename/kill；terminal 顶部 + 长按进入 quick-tab picker
- 当前剩余 blocker：设备安装更新包时被系统拒绝，需要 Jason 在手机上确认安装权限后再做 APK 真机回归
- 2026-04-20 当前重点：active tab 不能退化成 idle backfill 频率；reconnect 路径的 websocket onopen 也必须同步 `stream-mode=active|idle`，否则 active 也会出现秒级延迟
- 2026-04-20 当前重点：手势滚动一旦进入历史阅读态，必须保持锁定到输入发生为止；不能在 buffer 更新/重渲染时被拉回底部
- 2026-04-20 当前重点：scrollback/buffer 要改成“绝对行号 + 最新连续尾段”模型；带 gap 的旧 buffer 不能再被压扁拼接，否则会同时破坏补历史和阅读锚点
- 2026-04-20 新需求进入队列：悬浮球内加入预输入编辑器（输入框 + 快捷列表 + 剪贴板 + 发送/加号），以及 tab 长按重排 / 双击改名
- 2026-04-20 新需求进入队列：响应式排版要按手机 / 平板 / 折叠屏 / 分屏做分层评估，必要时支持双栏/三栏多 active tab
