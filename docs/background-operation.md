# 后台运行与启动方式

Car Utils 2.0 以一个原生 Node 进程运行：同一个 Fastify 服务同时提供页面、API 和 SQLite 存储，由 macOS 的 launchd 托管。不再需要 Docker Desktop、Terminal 或 IDE 常驻。

## 组成

| 项目 | 位置 |
| --- | --- |
| 后台服务 | `~/Library/LaunchAgents/com.carutils.server.plist`（登录自启、崩溃自动重启） |
| App 图标 | `~/Applications/Car Utils.app`（Launchpad / Spotlight 可搜到） |
| 数据库 | `~/Library/Application Support/Car Utils/car-utils.sqlite` |
| 自动备份 | `~/Library/Application Support/Car Utils/backups/`（启动及每小时检查，最新快照超过 24 小时才新建，自动和手动合计保留最近 30 份） |
| 日志 | `~/Library/Logs/Car Utils/server.log` |
| 访问地址 | `http://localhost:4173/`（端口可用 `.env` 的 `CAR_UTILS_APP_PORT` 修改） |

## 安装

```bash
npm run setup
```

或在 Finder 里双击 `start-car-utils.command`。安装过程：

1. 安装依赖并构建前端、后端。
2. 停止旧版 Docker 容器并关闭其自动重启（容器和数据卷都保留）。
3. 若本机还没有数据库，从 Docker 数据卷 `car-utils_car-utils-sqlite` 只读复制一份，校验完整性后启用。
4. 写入 launchd 服务并等待健康检查通过。
5. 生成 `Car Utils.app` 并打开。

打开 App 时会优先使用 Chrome / Edge / Brave 的独立窗口模式（无标签栏、像原生 App）；都没有安装时使用默认浏览器。想始终用默认浏览器，在 `.env` 里设置 `CAR_UTILS_BROWSER=default`。

## 日常命令

```bash
npm run car -- status     # 运行状态、数据位置
npm run car -- restart    # 拉取新代码后：npm run app:restart（会重新构建）
npm run car -- stop       # 停止（下次登录 macOS 会自动启动）
npm run car -- backup     # 立即备份
npm run car -- logs       # 最近日志
npm run car -- uninstall  # 移除服务与 App 图标，保留全部数据
```

## 手机访问

默认只监听本机。先在 Mac 注册并确认旧数据，再按 [手机指南](iphone-cloudbase-guide.md) 启用可信局域网。修改 `.env` 后需要 `npm run car -- restart`，双击已有 App 不会重写启动参数。

## 数据安全

- 迁移只读取 Docker 数据卷，从不修改或删除它。确认新版本稳定后，可以自行在 Docker Desktop 里删除旧容器；数据卷可以一直留作备份。
- 强制从原 Docker 卷重建本机库是**整库替换，不是合并**。先分别导出需要保留的 JSON，停止 Docker 项目与 Mac 服务，保持 Docker Desktop 运行，再执行 `npm run car -- migrate --force` 和 `npm run car -- start`。已有数据库会先生成独立的迁移前快照。无需替换整库时优先用 JSON。
- 不要修改已有账户使用的 `AUTH_PASSWORD_PEPPER`。如果启用了该值，须和备份分开安全保管。SQLite、JSON、浏览器备份都是明文。

## 恢复全库快照

恢复包括所有账户、当时的密码和全部车辆。仅从你信任的本机 SQLite 快照恢复。正常恢复前先让所有设备完成保存，导出未同步的 JSON 并关闭页面。旧页面、待重放的浏览器备份或再次云同步，都可能把更晚的记录重新合入。

```bash
npm run car -- backup
npm run car -- stop
npm run car -- restore "$HOME/Library/Application Support/Car Utils/backups/实际快照文件名.sqlite"
npm run car -- start
npm run app:status
```

命令会在同一文件系统中准备候选库，检查 SQLite 完整性、外键、账本结构和版本，失效候选库中的旧会话，再备份原库并替换。失败时不要手动删除 SQLite 日志文件。成功后用新浏览器配置文件登录，先核对记录；如需回退，停服后对命令打印的 `car-utils-before-restore-*.sqlite` 再执行恢复。恢复前、迁移前快照不参加常规 30 份轮转。

## Docker（可选）

`npm run docker:up` 构建并启动 Web 与 API；`npm run docker:stop` 停止。默认 Web 端口 4173 与 Mac 版冲突，请先停掉 Mac 版或使用不同端口。先保持默认回环监听完成注册与旧库认领。Docker 的 API 端口默认 3001，仅映射到宿主机回环地址；容器数据库为 `/app/data/car-utils.sqlite`，使用 `car-utils-sqlite` 命名卷，与 Mac 版独立。不要执行 `docker compose down -v`。
