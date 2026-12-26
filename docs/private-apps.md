# 私人应用入口（macOS）

Mac 登录后运行两个独立的 LaunchAgent：应用只监听回环地址，`private-apps` 隧道主动连接 Cloudflare。不要在路由器开放端口。Mac 需保持登录、联网且不休眠。锁屏和退出登录不同。

## iPhone

用 Safari 打开配置好的 HTTPS 地址，使用白名单内的 Cloudflare 账户验证身份（若使用 Google 注册，选 Continue with Google），再用原有车务账户登录。可分享 → 添加到主屏幕。选择「记一笔 → 截图记账」，从照片图库多选图片。确认服务器已保存再关闭。和 Mac 使用同一个数据库，不需要操作云同步。Access 到期时先保存好原图，重新打开网站进行身份验证，再查历史是否已入账。

## 新增应用

1. 每个项目只绑定一个独立的回环端口。先在 Cloudflare One → Access controls → Applications 建立 Self-hosted 应用，填完整子域名，路径留空，覆盖整个站点和 API。只关联一个 Allow → Emails 精确邮箱策略，不配置 Everyone、Bypass 或通配域名。若要复用策略，确认允许的人完全相同，修改共享策略会影响所有关联项目。
2. 取得该应用自己的 AUD 和团队名。用本机 `cloudflared tunnel login` 授权，首次运行 `cloudflared tunnel create private-apps`。已有隧道不要重建。保持证书和凭据仅当前用户可读，不放入仓库或项目目录。
3. 编辑 `~/.cloudflared/private-apps.yml`。下面是示例；新项目在末尾 404 之前增加一条独立规则，不能共用其他项目的 AUD。不要覆盖原始 Host。只有连接器验证 Access 令牌；应用收到的代理头不能替代身份验证。

```yaml
tunnel: <tunnel-id>
credentials-file: /Users/<user>/.cloudflared/<tunnel-id>.json
protocol: http2
ingress:
  - hostname: car.example.com
    service: http://127.0.0.1:4173
    originRequest:
      access:
        required: true
        teamName: <team-name>
        audTag:
          - <application-aud>
  - service: http_status:404
```

4. Car Utils 的项目本地 `.env` 写入 `CAR_UTILS_REMOTE_HOST=car.example.com`（只填主机名），保持 `CAR_UTILS_HOST=127.0.0.1`，执行 `npm run app:restart`。外网禁止注册、修改账户及管理备份。应用端仍检查登录和写入来源，不信任代理提供的邮箱。
5. 先用 `service: http_status:403` 验证入口。运行 `cloudflared tunnel --config ~/.cloudflared/private-apps.yml ingress validate`，然后 `cloudflared tunnel route dns private-apps car.example.com`。匿名请求根路径、`/api/store`、POST `/api/fuel/recognize` 应被 Access 重定向至本团队或拦截，不能直接返回应用内容。再切换到实际服务地址，重新验证配置并重启连接器。确认授权账号可见应用登录页，匿名请求仍被拦截。

## 日常维护

本机连接器由 `~/Library/LaunchAgents/local.private-apps.cloudflared.plist` 启动，运行 `cloudflared tunnel --config ~/.cloudflared/private-apps.yml --no-autoupdate --loglevel warn run`。更新连接器后重启；如改应用端口，同时更新 ingress。日志位于 `~/Library/Logs/private-apps-cloudflared.log`。

```sh
npm run app:status
cloudflared tunnel info private-apps
launchctl print gui/$(id -u)/local.private-apps.cloudflared
# 更新配置后重启所有共享此隧道的入口
launchctl kickstart -k gui/$(id -u)/local.private-apps.cloudflared
# 紧急停用所有入口（当前登录会话）
launchctl bootout gui/$(id -u)/local.private-apps.cloudflared
# 恢复
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/local.private-apps.cloudflared.plist
```

永久下线单个项目：先删除其 DNS 路由和 ingress 规则，重启连接器并检查不可达，最后移除 Access 应用。不要反过来。公网域名可被发现，Access 保护的是应用内容。核对 [Access 席位](https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/) 和 [套餐用量](https://www.cloudflare.com/plans/zero-trust-services/)，免费基础费不等于账户消费上限。
