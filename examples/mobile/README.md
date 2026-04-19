# wterm-mobile

Android 终端 example，基于 Capacitor + @wterm/react。

## 当前真源

- `docs/spec.md`：做什么，不做什么
- `docs/architecture.md`：模块边界与数据流
- `docs/dev-workflow.md`：怎么开发、怎么验收
- `docs/ui-slices.md`：页面级切片与文件 ownership
- `docs/decisions/`：关键决策冻结点
- `task.md`：当前任务板
- `CACHE.md`：本轮短期上下文
- `MEMORY.md`：长期项目经验
- `evidence/`：截图、日志、安装态证据
- `scripts/`：构建 / 安装 / 验证脚手架
- `note.md`：agent 自己看的工作笔记，不是项目主真源

## 快速开始

```bash
pnpm --filter @wterm/mobile dev
pnpm --filter @wterm/mobile type-check
pnpm --filter @wterm/mobile build
cd examples/mobile && npx cap sync android
```

`dev` 使用 portless，访问命令输出里的 `*.localhost` 地址，不写死端口。

## 约束

- 不修改 `@wterm/core`、`@wterm/dom`、`@wterm/react`
- 手机端只做 client
- 运行态改动必须有真机或安装态证据
