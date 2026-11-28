# 词芽同步后端

Cloudflare Workers + D1。邮箱验证码通过 Resend 发送，验证码只保存 HMAC 摘要；登录令牌只保存 SHA-256 摘要。

用户接口：

| 接口 | 用途 |
| --- | --- |
| `GET /health` | 服务及发信配置状态 |
| `POST /v1/auth/request-code` | 获取验证码，返回挑战标识 |
| `POST /v1/auth/verify` | 验证并注册或登录 |
| `POST /v1/auth/logout` | 撤销当前设备令牌 |
| `POST /v1/sync` | 带版本条件的上传及增量拉取 |

验证码有效十分钟、最多五次尝试、只能使用一次。相同邮箱至少间隔六十秒发送，并有邮箱、IP 和全局限额。登录令牌有效九十天，退出时撤销。

同步请求必须携带登录令牌。用户 ID 从令牌取得，不接受客户端指定其他账号；每个账号的数据查询都带用户条件。写入采用版本比较及幂等操作 ID，删除记录保留为墓碑。同步历史暂不压缩，使用量增长时需增加历史归档策略。

数据库迁移见 `migrations/`，发信配置和部署步骤见 [配置说明](../docs/SYNC-SETUP.md)。

测试使用 Node.js 自带 SQLite，在内存数据库运行实际迁移及 SQL，并模拟邮件投递，不向真实邮箱发信。

```sh
node --test tests/sync-backend.test.js
```
