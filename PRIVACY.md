# 词芽隐私政策

最后更新：2026年11月28日

## 本地功能

未登录时，收藏、译文、例句、笔记、网页标记、查询缓存和设置保存在本机浏览器。从网页收藏时，还会保存该页面的标题和链接，方便返回原文。PDF 在浏览器本机解析，不上传文件。

AI 服务商 API Key 保存在扩展本地存储，不加入收藏、CSV 或云端同步。网页内容脚本通过后台获取阅读所需的设置和词库，不接收服务商密钥或登录令牌。可以在设置中删除密钥。

## 查询服务

- 在线翻译会向 MyMemory 发送待查询文字。
- 单词查询可能向 Free Dictionary API 和 Tatoeba 发送单词，以获取释义、发音和例句。
- 用户主动请求 AI 内容时，会向自己配置的服务商发送选中文字、可用的原句和简短词义；API Key 仅发送给对应服务商鉴权。连接测试也会发送请求，可能计费。
- 浏览器支持本机翻译时，可以在本机处理文字。

查询请求通过 HTTPS 直接发送给相应服务商，按其政策处理。词芽同步后端不代理这些查询。

## 邮箱账号与同步

邮箱登录与同步是可选功能。未登录可以继续使用本地功能。申请登录验证码时，邮箱地址由词芽后端处理，并交给 Resend 发送邮件。后端保存验证码摘要、有效期和尝试次数，不保存明文验证码。

v1.9.0 的线上服务使用 Resend 测试发信域名。只有词芽维护者在 Resend 注册时使用的邮箱可以收到真实验证码并注册词芽账号。向其他邮箱开放前需要验证发信域名。

登录后，词芽将收藏词汇、释义、例句、笔记、收藏来源链接及普通网页手动标记同步到 Cloudflare Workers 和 D1。手动标记包括网页 URL、选中文字、相邻文字、文档路径和字符位置，用于在同一网页恢复标记。这些数据按账号隔离。

首次登录会合并本地与云端数据。开启自动同步后，修改会在后台同步；关闭后仍可手动同步。所有网页匹配优先读取本地缓存。API Key、AI 服务配置、生成的 AI 内容、设备工作模式和界面配色不参与同步。

登录令牌保存在本机扩展存储中，后端仅保存令牌摘要，有效期为九十天。退出登录会清除当前本机登录状态并尝试撤销服务器令牌，保留本地收藏与云端数据。切换账号时，各账号的本机数据分别保存，避免上传到其他账号。

删除通过删除标记同步；后端保留同步所需的修改历史。本机也可能保留首次合并备份和最近二十条冲突副本。退出登录不等于删除这些备份或注销账号。需要清理云端账号数据时，请通过项目联系方式提出请求。

服务提供方可能依据其政策处理网络信息。后端对验证码发送和同步请求限流，IP 以摘要用于发送限流。程序不主动记录验证码、登录令牌或 API Key。

## 用途与联系

词芽不出售用户数据，不将数据用于广告，也不用于与词芽阅读、词汇学习及同步无关的目的。除用户收藏和标记的来源外，不上传完整浏览历史或整篇网页。

如有问题或需要删除云端账号数据，可通过 [GitHub 项目](https://github.com/TianyangLiu7787/wordsprout-extension)联系维护者。公开反馈中请勿填写验证码、密钥或私人笔记。

---

# WordSprout Privacy Policy

Last updated: November 28, 2026

## Local use and lookup services

Without signing in, saved vocabulary, translations, examples, notes, page marks, lookup caches, and preferences stay in this browser. Saved vocabulary can include its source page title and URL. PDF files are processed locally and are not uploaded.

Online lookups send the necessary text to MyMemory, Free Dictionary API, or Tatoeba. Explicit AI requests send the selected text, available source sentence, and short dictionary meaning to the provider configured by the user. The API key is sent only to that provider. Connection tests may incur provider charges. Supported on-device translation runs locally. The sync backend does not proxy these requests.

Provider API keys are stored in local extension storage and are excluded from saved items, CSV exports, and cloud sync. Content scripts receive reading settings and vocabulary through the background worker, not provider keys or login tokens.

## Optional email accounts and sync

Email sign-in is optional. The backend processes the email address and uses Resend to deliver login codes. It stores a code digest, expiration time, and attempt count, not the plaintext code.

The hosted service in v1.9.0 uses a Resend test sender domain. Only the email address used to register the maintainer’s Resend account can receive a real code and register a WordSprout account. Registration with other addresses requires a verified sending domain.

After sign-in, vocabulary, meanings, examples, notes, source links, and supported webpage marks are synced through Cloudflare Workers and D1. Marks include the page URL, selected text, surrounding text, DOM paths, and character positions. Server queries are scoped to the authenticated account.

Initial sign-in merges local and cloud data. Automatic sync can be disabled while retaining manual sync. Webpage highlighting reads the local cache. Provider keys, AI settings, generated AI content, work mode, and appearance preferences are not synced.

Login tokens are stored locally; the server stores only their digests. Sessions last ninety days. Signing out clears the local session and attempts server-side revocation, while preserving local and cloud data. Local workspaces are kept separately when switching accounts.

Deletion uses sync tombstones. The backend retains revision history needed for sync. Initial merge backups and up to twenty recent conflict copies may remain locally. Signing out does not remove those backups or delete the account. Contact the maintainer to request cloud account deletion.

Providers may process network information under their own policies. IP digests are used to rate-limit code delivery. The application does not deliberately log codes, tokens, or API keys.

## Purpose and contact

WordSprout does not sell user data or use it for advertising or purposes unrelated to its reading, vocabulary, and sync features. It does not upload full browsing history or whole webpages. Questions and cloud deletion requests can be directed to the maintainer through the [GitHub project](https://github.com/TianyangLiu7787/wordsprout-extension). Do not include private notes, codes, or credentials in public reports.
