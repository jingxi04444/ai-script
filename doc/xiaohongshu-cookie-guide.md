# 小红书 Cookie 获取与更新指南

本文用于为 AI Script「品类爆款链接」配置小红书采集登录态。Cookie 只允许保存到
管理后台「市场采集」的加密配置中，不得写入 `.env`、Redis、任务参数或日志。

## 1. 前置条件

- 使用桌面版 Chrome。
- 使用可正常浏览和搜索的小红书账号登录网页版。
- 完整 Cookie 必须同时包含 `a1` 和 `web_session`。
- `web_session` 由小红书服务端签发，不能手写、伪造或只复制 `a1` 代替。

## 2. 通过 Chrome 网络面板获取

1. 打开 `https://www.xiaohongshu.com/explore` 并完成登录。
2. 在页面内搜索一次任意品类，例如“油烟机”。
3. 按 `F12` 打开开发者工具，进入 `Network`，选择 `Fetch/XHR`。
4. 刷新页面或重新搜索，找到包含 `/api/sns/web/` 的请求。
5. 打开该请求，进入 `Request Headers`；如有 `Raw` 视图，切换到 `Raw`。
6. 复制完整的 `Cookie` 请求头值。
7. 打开 AI Script 管理后台「市场采集」。
8. 点击小红书卡片的「编辑配置」，粘贴完整 Cookie 并保存。
9. 点击「检测 Cookie」，状态显示“Cookie 有效”即配置成功。

复制时不要只复制 `a1`、`web_id` 等单个字段。请求头中的完整 Cookie 是首选来源，
因为它能覆盖普通 Cookie 和 HttpOnly Cookie。

## 3. 通过 Cookie-Editor 辅助核对

浏览器已安装 Cookie-Editor 时，可以在开发者工具的 `Cookie-Editor` 标签中查看
`web_session` 是否存在。由于浏览器会把普通 Cookie 与 HttpOnly Cookie 分开暴露，
不建议只依赖该扩展导出的值；优先使用第 2 节网络请求头中的完整 Cookie。

## 4. 后台配置要求

- Cookie：粘贴完整登录态。
- 提醒手机号：填写可接收短信的 11 位手机号。
- 短信提醒：建议开启，连续检测失败 2 次后发送过期提醒。

后台会使用 AES-GCM 加密 Cookie 和手机号，Python Skill 只在执行时通过内部令牌临时读取。

## 5. 常见错误

### `登录已过期`

Cookie 已被平台轮换或账号退出。重新登录网页版，按第 2 节重新复制完整 Cookie。

### `a1` 缺失

当前值不是完整 Cookie。重新从 `/api/sns/web/` 请求的 `Request Headers` 中复制。

### `web_session` 缺失

`web_session` 通常是 HttpOnly Cookie，只复制页面脚本可见的 Cookie 会缺失该字段。
请从网络请求头复制完整 Cookie。

### `b1 runtime failed to start: No such file or directory: node`

这不是 Cookie 失效，而是 Python 采集进程找不到 Node。确认 Node 已安装：

```bash
node --version
```

Workflow Runner 的兼容启动器会自动探测 nvm、Homebrew 和 `/usr/local/bin` 下的 Node。
修改启动器后需要重新启动 Workflow Runner。

### `JS x-rap-param 生成失败：zlib.crc32 is not a function`

这是 Node 版本过旧，不是 Cookie 失效。当前小红书签名脚本要求支持 `zlib.crc32`
的 Node 版本。Workflow Runner 的兼容启动器会自动选择满足要求的 Node 20、22 或 24，
避免误用机器上的旧版 Node 16/18。

### `JS x-rap-param 生成失败`

优先检查 Node：

```bash
node -e "console.log(typeof require('zlib').crc32)"
```

应输出 `function`。如果输出 `undefined`，请安装或切换到新版 Node，然后重启
Workflow Runner。其他 Node stderr 会由项目兼容启动器保留在后台错误信息中。

## 6. 安全要求

- 不截图、不转发 Cookie。
- 不把 Cookie 粘贴到聊天、工单或普通文本文件。
- 后台只显示“已加密配置”，不会回显原值。
- 发现账号异常或 Cookie 泄露时，立即在小红书退出登录，并重新生成登录态。
