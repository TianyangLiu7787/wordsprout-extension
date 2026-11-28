# WordSprout Privacy Policy

**Last updated: November 28, 2026**

WordSprout is a browser extension for English learning. This policy explains what information the extension handles and how it is used.

## Information stored on your device

WordSprout stores your saved words and phrases, translations, notes, lookup cache, and display and site preferences in the browser's extension storage. When you save vocabulary from a webpage, WordSprout may also save that page's title and URL with the item so you can return to the source. This information stays in your browser and is not sent to the WordSprout developer. You can delete saved entries in WordSprout or clear the extension's data through your browser.

If you enable optional AI services, provider API keys are stored persistently in local extension storage on this browser, not in browser sync storage. Saved AI results are stored with the corresponding vocabulary item. API keys are not included in saved items or CSV exports. You can replace or delete each key in Settings. Anyone with access to your browser profile may be able to access locally stored keys.

## Information sent to online services

When you look up text, WordSprout sends only the text needed for that lookup to the relevant service:

- MyMemory Translation API receives text that needs online translation.
- Free Dictionary API may receive an English word to retrieve its definition, pronunciation, or examples.
- Tatoeba may receive an English word to find bilingual example sentences.
- If you actively request AI content, the selected text, an available source sentence, and a short dictionary meaning are sent to the AI provider and model you configured. The API key is sent only to that provider for authentication. Connection tests send a short test message and may incur provider charges. Ordinary viewing, revision, and model switching do not make AI requests.

These requests are sent directly from your browser to the named providers over HTTPS. Those providers may process request data, including network information, under their own policies. WordSprout does not operate a server that collects these queries. If the browser's on-device translation is available, it may be used as a local fallback.

PDF files opened in WordSprout's PDF reader are processed in the browser and are not uploaded. If you look up text selected from a PDF, that selected text is handled by the relevant lookup service as described above.

## Information WordSprout does not collect

WordSprout does not require an account and does not collect names, email addresses, passwords, payment details, health information, location, or full browsing history. It does not sell user data, use it for advertising, or use it for purposes unrelated to English learning. It does not run analytics or tracking.

## Changes and contact

This policy may be updated if WordSprout's data practices change. Questions can be submitted through the [WordSprout GitHub repository](https://github.com/TianyangLiu7787/wordsprout-extension/issues).

---

# 词芽隐私政策

**最后更新：2026年11月28日**

词芽是一款英语学习浏览器扩展。本政策说明词芽处理哪些信息以及如何使用这些信息。

## 保存在设备本地的信息

词芽会将用户收藏的单词和短语、译文、笔记、查询缓存、界面设置和网站设置保存在浏览器扩展存储中。用户从网页收藏词汇时，词芽还可能一并保存网页标题和网址，方便返回原页面。这些信息保存在用户的浏览器中，不会发送给词芽开发者。用户可以在词芽中删除收藏，也可以通过浏览器清除扩展数据。

如果启用可选的 AI 服务，服务商 API Key 会持久保存在这台浏览器的扩展本地存储中，不使用浏览器同步存储。生成的 AI 内容保存在对应收藏词中；API Key 不写入收藏词或 CSV 导出文件。用户可在设置中更换或删除各服务商密钥。有权访问该浏览器配置文件的人可能读取本地保存的密钥。

## 发送给在线服务的信息

用户查询内容时，词芽会将完成该次查询所需的文字发送给相应服务：

- 在线翻译时，将待翻译文字发送给 MyMemory Translation API。
- 查询英文单词时，可能将单词发送给 Free Dictionary API，以获取释义、发音或例句。
- 查询双语例句时，可能将英文单词发送给 Tatoeba，以查找双语例句。
- 用户主动点击 AI 生成按钮时，词芽会将选中文字、可用的网页原句及简短词典释义发送给用户配置的 AI 服务商和模型，并仅向该服务商发送 API Key 用于鉴权。连接测试会发送简短测试文字，可能产生服务商费用。普通查看、复习和切换模型不会触发 AI 请求。

这些请求由浏览器通过 HTTPS 直接发送给上述服务。服务提供方可能依据各自的政策处理请求数据，包括网络信息。词芽开发者不运营用于收集查询内容的服务器。若浏览器支持本机翻译，词芽可能在本机使用该功能作为回退。

词芽 PDF 阅读器在浏览器本机解析 PDF 文件，不会上传 PDF 文件。如果用户查询 PDF 中选中的文字，该文字会按上述说明发送给相应查询服务。

## 词芽不会收集的信息

词芽不要求用户注册账号，也不收集姓名、电子邮箱、密码、支付信息、健康信息、位置或完整浏览历史。词芽不出售用户数据，不将用户数据用于广告或与英语学习无关的目的，也不运行分析或跟踪服务。

## 政策变更与联系

如果词芽的数据处理方式发生变化，本政策将相应更新。如有疑问，请通过 [词芽 GitHub 仓库](https://github.com/TianyangLiu7787/wordsprout-extension/issues)提交。


## Global work modes / 全局工作模式

Your work mode is saved locally and shared across extension pages. Highlight Only and Silent modes block translation, AI generation, connection tests, and new favorite saves. Switching modes does not delete vocabulary or notes. Active translation and AI requests are aborted when leaving Translate mode; a provider may already have received a request sent before the switch.

工作模式选择保存在本机，并同步至扩展页面。仅高亮模式与静默模式会阻止翻译、AI 生成、连接测试和新增收藏。模式切换不会删除收藏与笔记。离开翻译模式时，正在进行的翻译和 AI 请求会被中止；服务商可能已经接收切换前发出的请求。


## Manual page highlights / 手动网页高亮

Manual highlights are stored separately from favorites in local extension storage. Each record contains its page URL, selected text, text-node paths, character offsets, up to 64 surrounding characters on each side, and a creation time. This information is not sent to translation or AI services. Marks are restored only at their verified original positions, and deleting a mark deletes that local record. Highlight Only mode does not automatically match saved vocabulary.

手动网页高亮与收藏词库独立，记录保存在扩展本地存储中，包含网页 URL、选中文字、文本节点路径、字符偏移、前后各最多 64 个字符的邻近文字和创建时间。这些信息不发送至翻译或 AI 服务。仅验证原位置后恢复标记；删除高亮会删除对应本地记录。仅高亮模式不自动匹配收藏词。
