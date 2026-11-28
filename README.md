# 词芽 · WordSprout

让生词，在阅读里反复遇见。

面向中文使用者的英文阅读扩展。网页划词查释义，保存生词和笔记，再在后续阅读中遇见收藏词。

[Edge 商店安装](https://microsoftedge.microsoft.com/addons/detail/%E8%AF%8D%E8%8A%BD-%C2%B7-wordsprout/eeaafchddnkndodebmeclpdlnnfokimg) · [产品介绍](https://ciya-wordsprout.rth1.xyz/) · [版本下载](https://github.com/TianyangLiu7787/wordsprout-extension/releases) · [更新记录](CHANGELOG.md) · [开发日志](docs/devlog/README.md)

## 功能

- **划词翻译**：选中网页中的单词、词组或句子，即可查看翻译结果。支持右键翻译及侧边栏手动输入，满足英译中和中译英的学习需求。
- **多维词汇释义与例句**：提供音标、单词发音、分词性释义、英文解释及例句，帮助用户深入理解词汇的含义与用法。
- **个人词汇收藏夹**：支持生词收藏、译文修改、个人笔记、来源网页回溯、词汇搜索及批量管理，支持 CSV 文件导出。
- **收藏词自动高亮**：自动识别并高亮已收藏的词汇及其词形变体，在新的阅读语境中复现收藏的单词。支持自定义高亮颜色、透明度及单独设置词汇的高亮状态。
- **灵活的工作模式**：提供翻译模式、仅高亮模式和静默模式，支持网页文字的独立标记，适应不同的阅读与学习场景。
- **个性化阅读设置**：支持深浅色界面、字号调整、高亮样式设置及不同网页的翻译弹窗管理。
- **AI 辅助**：支持接入自定义 AI 服务，结合阅读语境查询词汇释义、常见搭配及相关表达，自由选择 AI 服务商和模型。
- **多端同步（测试）**：支持邮箱验证码登录，在电脑与 Android Edge 之间同步收藏词汇、个人笔记及网页高亮记录。

<table>
  <tr>
    <td><img src="docs/images/lookup.png" alt="网页划词与笔记" width="480"></td>
    <td><img src="docs/images/favorites.png" alt="收藏词在阅读中重现" width="480"></td>
  </tr>
  <tr>
    <td><img src="docs/images/appearance.png" alt="界面与高亮外观设置" width="480"></td>
    <td><img src="docs/images/ai.png" alt="自定义 AI 服务" width="480"></td>
  </tr>
</table>

## 三种工作模式

| 模式 | 用途 |
| --- | --- |
| 翻译模式 | 划词翻译、收藏笔记、AI 查询和收藏词重现 |
| 仅高亮模式 | 标记当前选中文字，不加入收藏夹 |
| 静默模式 | 暂停网页弹卡、高亮和查询，保留历史数据 |

在侧边栏“设置 → 工作模式”中切换。收藏词重现和手动标记可分别设置颜色与不透明度。

## 安装与使用

推荐从 [Microsoft Edge 扩展商店](https://microsoftedge.microsoft.com/addons/detail/%E8%AF%8D%E8%8A%BD-%C2%B7-wordsprout/eeaafchddnkndodebmeclpdlnnfokimg)安装。

需要手动体验 GitHub 版本时：

1. 在 [Releases](https://github.com/TianyangLiu7787/wordsprout-extension/releases) 下载 `WordSprout-Edge-Store-v版本号.zip` 并解压。
2. 打开 `edge://extensions`，开启开发人员模式。
3. 点击“加载解压缩的扩展”，选择包含 `manifest.json` 的文件夹。
4. 打开普通英文网页，划词查询。点击浏览器工具栏的词芽图标，可打开侧边栏。

更新手动安装的版本时，先备份需要的收藏，将安装文件更新到原目录，再点击扩展卡片上的“重新加载”并刷新网页。

GitHub 版本与商店审核、推送时间可能不同。AI 服务需要自行配置密钥，费用由所选服务商收取。

完整设置、PDF 使用和常见限制见 [使用说明](docs/USAGE.md)。

## 邮箱登录与同步

v1.9.0 的公共同步服务使用 Resend 的 `resend.dev` 测试发信域名。目前只有词芽维护者在 Resend 注册时使用的邮箱能收到验证码并注册词芽账号。面向其他邮箱的注册需等发信域名完成验证。任何用户均可在未登录时使用本地功能。[同步说明](docs/SYNC-SETUP.md)

Android 上的使用范围和安装方式见 [Android 说明](docs/ANDROID.md)。

## 数据与隐私

未登录时，收藏、笔记、手动标记和 API Key 保存在本机浏览器。启用账号同步后，收藏、笔记、来源和普通网页标记会同步到云端，API Key 和设备工作模式仍留在本机。在线查询会将所需文字发送给相应词典、翻译或 AI 服务。PDF 在本机解析，不上传文件。

详见 [隐私政策](PRIVACY.md)。词典与阅读器的来源及许可见 [ECDICT 说明](dictionary/README.md)和 [PDF.js 许可](vendor/package/LICENSE)。

## 开发

无需安装依赖。将本目录作为解压缩扩展加载到 Edge。修改后重新加载扩展并刷新网页。

使用 Node.js 24 运行检查：

```sh
node --test tests/*.test.js
```

涉及高亮或布局时，可在安装 Edge 的 Windows 设备运行：

```sh
node tools/smoke-page-highlights.mjs
node tools/smoke-settings-layout.mjs
```

打包与发布步骤见 [发布说明](docs/RELEASING.md)。

## 反馈

遇到问题可提交 [Issue](https://github.com/TianyangLiu7787/wordsprout-extension/issues)，写明浏览器版本、操作步骤、实际结果，必要时附截图。请勿附上 API Key。
