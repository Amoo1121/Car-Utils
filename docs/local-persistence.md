# 本机账本：保存、验证和故障处理

## 如何确认数据在哪里

| 启动方式 | 默认地址 | 数据位置 |
| --- | --- | --- |
| macOS App / launchd | http://localhost:4173/ | `~/Library/Application Support/Car Utils/car-utils.sqlite` |
| Vite 开发页 | http://localhost:5173/ | 没有独立数据库，代理到 `CAR_UTILS_API_PORT`，未设则使用 `CAR_UTILS_APP_PORT` 或 4173 |
| 从项目根目录 `npm run serve` | http://localhost:4173/ | `./data/car-utils.sqlite`，可用进程变量 `CAR_UTILS_DB_PATH` 覆盖 |
| Docker 桌面组合 | http://localhost:4173/ | 容器 `/app/data/car-utils.sqlite`，命名卷 `car-utils-sqlite`，API 默认映射到 127.0.0.1:3001 |

这些运行方式不应抢用同一端口。不要因为看到一个空账本就重新注册、清理浏览器或同步。先确认运行方式、地址和登录邮箱。Mac App 的数据库在项目目录外，退出浏览器或关闭终端不会删除它。

```bash
npm run app:status
curl -fsS http://127.0.0.1:4173/api/health
npm run car -- logs
```

健康接口的 `{"ok":true}` 只证明服务可用。登录后在「设置 → 数据与备份」核对记录数；管理员可以查看数据库路径和最近快照。未登录直接请求 `/api/store` 返回 401 是正常的。

可选：只读检查默认 Mac 数据库，输出完整性和账本数，不打印个人记录。

```bash
sqlite3 -readonly "$HOME/Library/Application Support/Car Utils/car-utils.sqlite" \
  'PRAGMA integrity_check; SELECT count(*) AS ledgers FROM user_stores;'
```

若只有开发页报错，用终端打印的 Vite 地址访问 `/api/health`。检查项目 `.env` 是否遗留了 Docker 的 `CAR_UTILS_API_PORT=3001`。注释后重启 Vite。若常驻版路径或 API 路由不对，先核对服务端口，构建后用 `npm run app:restart`，再刷新页面。

## 保存链路

1. 账户会话由后端验证。页面提交业务操作时先更新内存，立即尝试写当前账户的浏览器副本，并标记 `pending`。编辑表单中尚未提交的内容不属于已保存数据。
2. 同一个仓库的 GET、PUT 串行。每次写入携带当前账户标识和预期版本。服务端依赖会话决定所有者，SQLite 单条 SQL 比对版本并写入。只有当前最新提交的响应能确认备份。
3. 两个窗口发生 409 时，合并服务器返回的账本和本地修改，重试一次。后续提交也合入已知的服务器独有记录。若仍失败，显示未同步状态，保留可用副本。
4. 正常读取优先使用服务器。新副本明确标记未完成时合并重放；只有历史格式才参考时间和实体版本。没有有效会话时不会直接打开旧账户的浏览器备份。服务中断时保持页面打开，已登录页面可手动重试；可见页面会在断连状态下约每 30 秒及网络恢复时重试。
5. 「未同步」表示仅浏览器暂存；「无浏览器备份」表示后端可用但副本写入失败；「保存失败」表示两处都没写入，请保留窗口并立即导出 JSON。若会话切换，回到原账户处理未提交的副本。

## 数据格式和接口

- 数据库：`auth_users`、`auth_sessions`、`user_stores`，另保留旧 `app_store`。每个登录账户一个 JSON Store，记录仍按业务 id、userId、vehicleId 关联。旧 userId 可以不同于认证 ID。
- `GET /api/store`：200 返回完整账本；404 且 `store: null` 表示未创建；其他 404 不当作空库。GET/PUT 成功返回 `X-Car-Utils-Store-Version` 和 `X-Car-Utils-Updated-At`。
- `PUT /api/store`：创建发送 `If-None-Match: *`，更新发送 `If-Match: 版本号`。已有账本未带条件返回 428，版本冲突返回 409。新客户端通过 `X-Car-Utils-Account` 绑定预期账户，跨窗口切换返回 412。旧客户端缺此头时仍按会话认证。应用接口请求体上限 20 MiB，浏览器配额可能更小。
- `GET /api/system` 需登录，数据库路径、快照目录和列表仅管理员可见。`POST /api/system/backups` 仅管理员可用。
- 旧浏览器键 `car-utils-store-v1` 保留。新副本按 `:auth:<账户 ID>` 隔离。首次本机登录时按邮箱提取旧共享库的数据，匹配的旧浏览器记录也按归属合并。请用原来浏览器、同一地址与端口进行迁移。旧邮箱未做邮件验证，只能在可信主机操作。
- JSON 导入先校验、预览，按当前账户过滤并映射归属。相同 ID 比较更新时间及删除时间，时间相同保留本地。软删除和恢复均保留实体。CSV 是筛选结果，不用于恢复。

全库快照、Docker 迁移与回退步骤见 [后台运行](background-operation.md)。把重要备份另存到其他受保护的设备，同盘快照不能抵御磁盘故障。
