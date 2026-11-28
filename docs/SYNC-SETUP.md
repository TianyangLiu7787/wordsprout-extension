# 邮箱登录与同步配置

## 当前状态

- Worker：`https://wordsprout-sync.edge-extension.workers.dev`
- D1：`wordsprout-sync`，已应用 `0001_sync.sql`。
- 验证码签名密钥已作为 Worker Secret 配置，不在代码和扩展安装包中。
- Resend 测试域名已配置。真实验证码只投递到注册 Resend 的邮箱。
- 已使用该邮箱确认真实收信和登录，词芽显示同步时间。
- 首版只使用邮箱验证码，Microsoft 登录后续再接。

## 开放其他邮箱注册

1. 在 [Resend](https://resend.com/signup) 注册账号。
2. 准备一个你可以管理 DNS 的域名。在 Resend 的 Domains 中添加发信子域名，例如 `mail.example.com`。按照页面提供的值添加 DKIM、SPF 等验证记录，等待域名显示 Verified。
3. 在 Resend 的 API Keys 中创建仅用于发送邮件的密钥，权限选择 Sending access，并限制到验证过的域名。
4. 打开 Cloudflare 控制台 → Workers & Pages → `wordsprout-sync` → Settings → Variables and Secrets，添加两项 **Secret**：
   - `RESEND_API_KEY`：上一步创建的密钥。
   - `MAIL_FROM`：正式发信用已验证的域名，例如 `词芽 <login@mail.example.com>`。测试可用 `onboarding@resend.dev`。
5. 保存并部署。打开 [服务状态](https://wordsprout-sync.edge-extension.workers.dev/health)，`emailConfigured` 应变为 `true`。这个状态表示所需配置已填写，实际投递仍需要用注册邮箱验证。
6. 在词芽设置的“账号与同步”中，用自己的邮箱获取验证码并登录。再用另一台设备登录同一邮箱，测试收藏、笔记、标记和删除同步。

密钥只填入 Cloudflare 的 Secret，不要写进扩展设置、源码或 GitHub。使用 Secret 保存发信配置，可以避免以后通过 Wrangler 部署时被普通变量覆盖。

也可以在本机交互式终端配置：

```powershell
npx --yes wrangler@4.169.0 secret put RESEND_API_KEY --config server/wrangler.jsonc
npx --yes wrangler@4.169.0 secret put MAIL_FROM --config server/wrangler.jsonc
```

正式向其他人的 163、QQ、Gmail、Outlook 等邮箱发信，需要验证自己管理的发信域名。Resend 的 `resend.dev` 测试域名只能向自己注册 Resend 时使用的邮箱发信；Cloudflare 提供的 `workers.dev` 地址也不能代替你管理的发信域名。

参考：[域名验证](https://resend.com/docs/dashboard/domains/introduction)、[API Key 权限](https://resend.com/docs/dashboard/api-keys/introduction)、[测试域名限制](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)。

## 数据与冲突

- 未登录时，收藏和标记仍只保存在本地。
- 首次登录会保留一份原有本地数据备份，然后合并本地与云端收藏。尚未与账号同步过的本地条目会作为新导入保留，避免首登时被旧删除记录抹去。
- 自动同步开启后，本地改动会延迟合并上传；后台约每五分钟检查一次。关闭自动同步后，可点击“立即同步”。
- 同步包含收藏词汇、释义、例句、笔记、来源链接、每条收藏的高亮开关，以及普通网页的手动标记。
- API Key、AI 服务配置、生成的 AI 内容、工作模式、主题和配色不参与同步。
- 删除使用持久化删除标记。过期设备的旧修改不会直接恢复已删除条目；明确重新收藏可以恢复该词。
- 同一条收藏的不同字段尽量合并，同时修改的笔记会尝试合并。冲突原文保留在本机最近二十条冲突副本中，可在账号模块导出。
- 切换账号时，当前账号的数据保存在本机独立备份中，切回该账号可以恢复，不上传到另一个账号。退出登录保留当前本地数据。
- 所有网页匹配先读本地缓存。普通网页不能读取登录令牌或直接调用账号接口。

## 手动标记的跨设备恢复

手动标记按网页 URL 保存，保留查询参数并忽略锚点。跨设备恢复时先核对原位置，位置变化后再用选中文字与相邻文字定位。只有唯一匹配时才恢复，避免标错相同词句。

手机与电脑的正文不同、网址不同，或存在无法区分的重复内容时，可能跳过标记。内嵌 iframe 的文档实例标记继续保留本地，暂不跨设备重放；普通网页正文中的标记可同步。

## 验证范围

已覆盖自动化的验证码过期、单次使用、错误次数限制、发送间隔、账号隔离、两端合并、并发笔记、删除、断网恢复和账号切换。

仍需完成：

- 验证自有发信域名后，检查 163、QQ、Gmail 和 Outlook 等邮箱的收信。
- Android Edge 真机长按、拖动选区、打开扩展页面、横竖屏及锁屏恢复。
- 两台真实设备登录同一账号，验证收藏词重现与同页标记同步。

## 后端维护

```powershell
npx --yes wrangler@4.169.0 d1 migrations apply wordsprout-sync --remote --config server/wrangler.jsonc
npx --yes wrangler@4.169.0 deploy --config server/wrangler.jsonc
```

本次部署未执行套餐升级，也未配置付费专属服务。验证码发送另受 Resend 账号实际额度限制；后端默认每天最多发起八十次发送请求，并限制单邮箱、IP 的发送频率。使用量增加后应查看两家服务的额度面板。
