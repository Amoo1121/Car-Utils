# Car Utils

一台车的全部账目、提醒和数据，放在你自己的电脑上。

- **记一笔**：加油 / 充电、洗车（DIY 耗材自动算成本、扣库存）、保养、保险、年检、停车、维修……按 `N` 或点 `＋` 一步进入。
- **提醒**：保养、保险、年检等费用可设置下次日期或里程，首页按紧急程度提醒；按日均里程估算何时到期。
- **洞察**：真实油耗（支持“加满法”和“油表刻度法”）、每公里成本、月度支出构成、加油站对比、油价走势。
- **记录**：所有记录在一条时间线里，按月汇总、模糊搜索、导出 CSV；删除可撤销，回收站可恢复。
- **车库**：多车管理与归档；洗车耗材仓库带常用药剂库和联网查找产品资料。
- **⌘K**：搜索记录、跳转页面、切换车辆。支持深色模式，桌面与手机自适应。

## 安装与启动（macOS）

需要 Node.js 22.13 或更高版本，验证环境为 22.22.0。已安装时直接打开「Car Utils」，不用重新安装。

```bash
npm run setup
```

或在 Finder 中双击 `start-car-utils.command`。完成后：

- 从 Launchpad / Spotlight 打开 **Car Utils**（`~/Applications/Car Utils.app`）。
- 服务登录 macOS 时自动启动、崩溃自动恢复，不需要 Docker、Terminal 或 IDE。
- 数据库：`~/Library/Application Support/Car Utils/car-utils.sqlite`，每天自动备份到同目录的 `backups/`。

默认访问 [localhost:4173](http://localhost:4173/)，只监听本机。先在 Mac 上注册，第一个账户为管理员。移动项目目录或切换 Node 安装路径后要重新安装启动器。

从旧 Docker 版升级前先启动 Docker Desktop。安装脚本会停止原项目容器；只有本机还没有数据库且检测到原数据卷时，才会复制并校验旧库。Docker 不可用时可能新建空库，旧卷不会被删除。遇到空账本先核对数据路径和登录邮箱，**不要强制迁移或清空浏览器数据**。

常用命令：

```bash
npm run app:status        # 运行状态与数据位置
npm run car -- backup     # 立即备份
npm run app:restart       # 重新构建前后端并重启，之后刷新已打开的页面
npm run car -- logs       # 查看后端日志
npm run car -- stop       # 停止服务
npm run car -- start      # 启动已安装的服务
npm run car -- uninstall  # 移除服务与 App 图标（保留数据）
```

更新依赖时先备份，分别运行 `npm ci`、`npm --prefix server ci` 后再 `npm run app:restart`。修改 `.env` 中的运行端口或监听地址后运行 `npm run car -- restart`。

详见 [后台运行和恢复](docs/background-operation.md)、[持久化与排障](docs/local-persistence.md)、[本次改造与验证](docs/architecture-review.md)。

## 开发

```bash
npm ci
npm --prefix server ci
npm run dev        # 默认 5173，以终端打印出的 URL 为准
npm test           # 前端 Vitest、后端与快照 node:test
npm run typecheck
npm run build
npm --prefix server run build
```

**Vite 不会启动后端**。默认代理 `/api` 到常驻服务端口 `CAR_UTILS_APP_PORT`（4173），会读写真实数据库。旧 `.env` 的 `CAR_UTILS_API_PORT=3001` 会覆盖它，不跑独立后端时请注释。开发端口由 `CAR_UTILS_WEB_PORT` 设置。生产应用直接读取项目的 `dist`，不希望影响它时，构建请指定其他输出目录。

隔离开发：先构建后端，在两个终端分别执行以下命令。使用独立浏览器配置文件，避免同主机不同端口共享会话 Cookie。

```bash
PORT=3101 CAR_UTILS_DB_PATH="$PWD/server/data/dev.sqlite" node server/dist/index.js
CAR_UTILS_API_PORT=3101 npm run dev
```

### 目录结构

```text
src/
  app/          会话、路由、工作区上下文、外壳与命令面板
  domain/       纯业务逻辑：油耗、成本、提醒、时间线、各类记录服务（有单元测试）
  features/     页面（home / timeline / insights / garage / settings）与编辑器
  repositories/ SQLite API、localStorage 备份、认证
  ui/           Sheet、表单字段、图表、Toast 等基础组件
  styles/       设计令牌与样式
server/src/     Fastify：认证、Store、静态页面、自动备份、系统信息
scripts/        car-utils.mjs：安装 launchd 服务、生成 .app、迁移旧数据
```

## 数据与同步

- 每个账户拥有独立的 Store；密码使用 scrypt 加盐哈希，会话为 HttpOnly Cookie。
- 「本机已保存」表示账本服务已确认，**不表示已同步云端**。已登录页面遇到断连会尝试写浏览器备份，恢复后合并；数据库和浏览器都失败时，先导出 JSON，勿关闭窗口。冷启动仍需后端验证会话。
- 「设置 → 数据与备份」可预览、合并当前账户的 JSON；管理员还可创建全库快照。「记录」可按类型、关键词和日期筛选并导出 CSV。
- 外出时可用 [Cloudflare Access + Tunnel](docs/private-apps.md) 从 Safari 访问 Mac，无需开启局域网监听。局域网直连见 [iPhone 指南](docs/iphone-cloudbase-guide.md)。CloudBase 是可选的[手动加密同步](docs/sync-strategy.md)，不能代替登录后端。

联网查找耗材资料时只发送你输入的品牌和名称，不发送车辆、账户或记录数据；候选资料需要你确认后才会写入。

## 加油记录填写

- 加油量和挂牌单价按小票独立填写；实付金额与优惠金额互算，优惠不会改写加油量或挂牌单价。不填实付时按挂牌总价记录。
- 勾选“加满”会将加油后油位设为 100%；将油位调低或清空时，自动取消加满。
- 当前里程位于油位之后，允许小数且可留空。有油箱容量、上次加油里程/油位和有效历史油耗时，填写加油前油位会实时更新估算。估算只用于核对，不自动写入里程；条件不足时会明确使用历史日均里程推算（如有）。

### 截图记账（macOS）

油品下拉框优先匹配预设，其次匹配当前车辆未删除记录中的历史油品。可以改选，也可以选择「新增油品」，核对名称并保存订单后即可复用。未识别时可留空。旧名「爱跑98」统一显示为「爱跑98号车用汽油（VIB）」，与普通 98# 分开统计。

1. 选好车辆，打开「记一笔 → 截图记账」，也可以在新增加油表单里打开。可先指定订单日期，再选择、拖入或粘贴订单、车辆油位、总里程等截图。支持分次添加，最多 8 张，每张不超过 10 MB，支持 PNG、JPEG、HEIC。
2. 一张订单列表会识别出多笔候选。下拉框按日期、时间、升数和实付区分，同一天可以有多笔。每次只保存选中的一笔，点缩略图可对照原图核对。建议把站名、数量、单价、实付与日期截完整。
3. 加满时勾选「已加满」，加油后油位为 100%，可以只提供一张加油前油位图。不加满时可提供前后两张图。程序根据明确的标签或同日订单前后两小时内的车辆更新时间匹配，不按上传顺序或手机状态栏时间猜测。时间不明确时，可点「设为加油前 / 后」或对调，油位、总里程都可留空。
4. 小票应付与升数乘单价相差约一分钱以内时以小票为准，差距更大时需选择使用小票或按单价计算，实付金额独立保留。核对数据后点「确认保存」。
5. 发现疑似重复时可编辑原记录，或选择「只补空缺」补充原记录缺少的里程和油位。识别结果可能出错，尤其是截断、模糊或不同版式的订单，未确认的内容不会自动记账。

识别使用 **运行账本服务的 Mac** 上的 Apple Vision，需登录。服务在内存中处理单张图，不把图片或整段识别文字存入账本，不调用第三方识别服务。手机访问时图片会发到该 Mac；外网模式下 HTTPS 流量经过 Cloudflare，局域网直连请仅在可信网络使用。Docker/Linux 服务不提供识别，仍可手动记账。

Mac 上升级后运行 `npm run app:restart` 并刷新页面。构建时若提示找不到 Swift，先用 `xcode-select --install` 安装命令行工具，完成后重新构建。
