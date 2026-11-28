# 词芽开发约定

## Git 提交

- 使用 Conventional Commits：`type(scope): 简短中文说明`，scope 可省略。
- 类型使用 `feat`、`fix`、`docs`、`style`、`refactor`、`perf`、`test`、`chore`、`build`、`ci`。撤销提交可使用 `revert`。
- `style` 只表示缩进、行尾等代码格式调整。按钮颜色、布局或交互问题的修复使用 `fix`。
- 按功能模块和逻辑变更拆分提交。代码和对应测试可以放在同一次提交，不将无关功能合并，也不为增加数量机械拆分。
- 提交说明准确描述实际改动，不反复使用“更新版本”“优化体验”等笼统说法。
- 完成一个阶段并通过相关检查后再提交。外部配置或真机验收未完成时，在日志和交付说明中明确记录。
- 正式发布时，将版本号、CHANGELOG 和 Release 说明作为单独的 `chore(release)` 提交。
- 不重写已有提交历史，不为统一格式修改旧提交，不强制推送覆盖远程历史。

示例：

```text
fix(highlight): 将删除高亮按钮文字改为黑色
fix(android): 缺少桌面接口时仍能启动后台
feat(sync): 增加邮箱登录和双向词库同步
docs: 补充邮箱发信配置步骤
chore(release): 准备 v1.9.0 测试包
```

本仓库提供本地提交检查。新克隆后可运行：

```sh
git config core.hooksPath .githooks
```

## 验证与发布

- 自动化检查：`node --test tests/*.test.js`。
- 网页高亮与选区：`node tools/smoke-page-highlights.mjs`。
- 触屏模拟：`node tools/smoke-mobile.mjs`；模拟检查不能写成 Android 真机验收。
- 设置布局：`node tools/smoke-settings-layout.mjs`。
- 打包：`python tools/package-release.py --version 版本号`。
- 更新记录按版本和日期写实际变化，开发日志简要说明问题、做法及验证结果。
- 安装包放入 Releases；密钥、浏览器数据、Cloudflare 本地状态和临时文件不进入仓库。

## 目录维护

现阶段保留扩展根目录结构，后端放在 `server/`，说明放在 `docs/`，检查与打包工具放在 `tools/`。需要迁移至 `src/` 时，单独安排重构，同时更新 manifest、脚本路径、测试和打包流程，不夹在功能提交中。
