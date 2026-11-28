# 发布版本

Git 提交遵循 [开发约定](../AGENTS.md)。功能、修复和文档按逻辑分别提交；正式发布时，再用独立的 `chore(release): 发布 v版本号` 提交版本号、CHANGELOG 和 Release 说明。

## 发布前

1. 确认功能已完成，更新 `manifest.json` 的版本号。
2. 在 `CHANGELOG.md` 记录版本、日期和改动。只写实际变化，不把已有功能列为新增。
3. 在 `docs/releases/v版本号.md` 写本次发布说明。涉及设计取舍时，在 `docs/devlog/` 补一篇短日志。
4. 运行 `node --test tests/*.test.js`。涉及网页高亮或布局时，再运行对应的 Edge 检查脚本。
5. 运行 `python tools/package-release.py --version 版本号`，生成安装包和 SHA-256 文件。

## 上传与发布

将源码、文档和测试提交到 GitHub。安装包由 Release 保存，不将每个版本的 ZIP 重复加入源码目录。

推荐在提交完成后推送版本标签：

```sh
git tag v1.8.4
git push origin main
git push origin v1.8.4
```

仓库的 Release 工作流会检查版本号、运行测试、打包，并发布 ZIP 和 SHA-256 文件。也可以在 GitHub 的 Actions → Release → Run workflow 手动运行；此时使用所选分支的版本号。

发布失败时，先检查 Actions 日志。已有同名 Release 时，工作流会停止，不覆盖原附件。已发布版本需要修改时，使用新的版本号。

## 写法

- 更新记录：按版本和日期写“新增、调整、修复”，没有的分类不写。
- 开发日志：简短说明问题、做法、检查结果。
- 只记录已确认的结果，不补写未经核实的历史。
- GitHub 版本和 Edge 商店版本分别核对，不将上传 GitHub 写成商店已经更新。

源码目录不上传个人密钥、浏览器配置、海报源文件或无关课程材料。
