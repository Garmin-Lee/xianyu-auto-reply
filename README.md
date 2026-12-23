# 闲鱼自动回复系统 · 个人版

给自己一个人用的闲鱼多账号后台：自动回复、自动发货、在线聊天、订单、商品和擦亮都在一个页面里。

fork 自 [zhinianboke/xianyu-auto-reply](https://github.com/zhinianboke/xianyu-auto-reply)，保留了上游的核心功能，去掉了多用户、分销、充值和广告，重做了界面，补上了一些卖虚拟商品时常用的功能。

## 界面

截图里的账号、买家和订单都是测试数据。

**在线聊天**：左边账号和会话，中间聊天，右边买家、宝贝和订单

![在线聊天](docs/screenshots/chat.jpg)

**仪表盘**

![仪表盘](docs/screenshots/dashboard.jpg)

**订单管理**

![订单管理](docs/screenshots/orders.jpg)

**通知中心**

![通知中心](docs/screenshots/notices.jpg)

**手机版**

<img src="docs/screenshots/mobile-chat.jpg" width="280" alt="手机版聊天"> <img src="docs/screenshots/mobile-buyer.jpg" width="280" alt="手机版买家信息">

## 和上游的区别

| | 上游 | 个人版 |
| --- | --- | --- |
| 定位 | 多用户平台，可注册、分销、充值 | 只有一个管理员，自己部署自己用 |
| 广告 | 从作者服务器拉取广告、公告和弹窗 | 全部去掉，也不再请求作者服务器 |
| 界面 | 顶栏 + 标签页 + 多种主题 | 简约布局，固定主题色，支持深色和手机 |
| 在线聊天 | 收发文字、图片，账号要手动连接 | 服务器一直保持连接，右侧能看买家、宝贝和订单，常用操作直接点 |
| 自动发货 | 聊天令牌失效后仍显示在线，付款消息收不到也没有提示 | 每分钟检查一次能不能收到消息，失效自动换新重连，漏掉的订单自动补发并弹提醒 |
| 退款 | 退款后可调用外部注销接口 | 买家一申请退款就禁用没用过的卡密，用过的等退款成功再禁用 |
| 默认回复 | 每个新买家都发 | 可以只发给还没下单的买家 |
| 擦亮 | 过了零点就擦 | 每天 16:00 擦，赶在晚上流量高峰前 |
| 商品列表 | 下架、删除的商品会一直留着 | 自动同步，不在卖的自动隐藏 |

## 新增和改进

### 自动发货不漏单

聊天连接要用令牌（Token）注册。令牌过期或被别处登录顶掉后，连接和心跳都还正常，却收不到「买家已付款」，看起来在线但不发货。

- 连接时检查闲鱼有没有接受令牌，连上后每分钟再查一次；失效就作废旧令牌、换新的重连
- 闲鱼有时会暂停推送、要求重新对齐进度，收到就马上对齐；另外每 5 分钟核对一次有没有漏掉的消息
- 断线期间付款的订单由定时补发接着发，会补上缺少的规格和会话
- 账号断线超过 1 分钟，或付款 2 分钟还没发货，网页右下角弹出提醒并写明原因
- 获取令牌多一个「网页优先」：先用闲鱼官方接口，拿不到时才用远程接口。默认不变，在系统设置里选

### 在线聊天

按闲鱼卖家工作台的样子重做：

- **不用点连接**：服务启动后自动连上所有账号并一直保持在线，打开页面直接看，点一下就切换；掉线由服务器自动重连
- **列表存在后台**：会话列表连上时取一次，之后跟着闲鱼推送更新，打开网页不再重新查，不容易被限流
- **账号**：显示头像、闲鱼昵称、鱼小铺等级和账号 ID
- **会话列表**：显示订单状态（等待买家付款、等待买家收货、交易成功……）和商品图，可以搜昵称、只看未读
- **不自动已读**：看消息不会让买家看到「已读」，点了「已读」按钮才发；自己发的消息会显示买家已读还是未读
- **买家信息**：信用、省份、来访时间、好评率、在本店的消费情况，可以加备注
- **宝贝**：当前宝贝的曝光、浏览、想要人数，以及买家收藏和咨询过的宝贝
- **订单**：按状态筛选，直接提醒收货、发货、取消、加备注
- **发送**：文字、表情、图片、宝贝、位置、文件；截图可以直接粘贴
- **同意退款**：先在支付宝页面完成本人验证，再提交退款。系统不会自动退款，也不会跳过验证
- 会话列表和买家信息两栏可以拖动调宽度

买家、宝贝和订单卡片用的是卖家工作台的接口，账号需要开通鱼小铺；没开通的账号，订单会显示本系统自己的记录。

### 通知中心

把卖家工作台的通知中心同步过来：订单、售后、物流、评价、违规处理和小铺经营，按账号和类别看。只读，不会改闲鱼上的已读状态。

### 退款处理

所有账号待处理的退款放在一页，标出卡密用没用过，以及还剩多久闲鱼会自动退款（卖家一直不处理，到期自动退给买家）。

- 没用过的卡密申请时已经禁用，可以放着等闲鱼自动退，也可以马上同意
- 用过卡密的退款还剩不到 24 小时，网页右下角会提醒，免得忘了处理

### 退款自动禁用卡密

在账号设置里打开「退款订单注销」，填上自己卡密平台的接口地址和密钥：

- 买家申请退款：卡密没用过就马上禁用，用过的先保留
- 退款成功：保留的卡密一并禁用

<details>
<summary>接口约定</summary>

系统向你填的地址发送 `POST` 表单，设置了密钥时带上请求头 `Authorization: Bearer <密钥>`。

| 字段 | 说明 |
| --- | --- |
| `delivery_content` | 发给买家的内容（一份卡密调用一次） |
| `link_url` | 内容里的第一个链接 |
| `order_no` | 闲鱼订单号 |
| `stage` | `applied` 买家刚申请退款，`refunded` 退款成功 |

返回 `200` 表示处理完成。`stage=applied` 时如果卡密已经用过，返回 `{"result": "kept_used"}`，系统会等退款成功后再调用一次。返回 `404` 或 `400` 不再重试。

</details>

### 商品和擦亮

- 商品每 20 分钟同步一次，打开商品页时也会同步。闲鱼上下架或删除的商品会自动从列表隐藏，规格、卡券关联等设置都留着，重新上架后自动恢复
- 每天 16:00 自动擦亮，在账号管理里按账号打开。时间在 `scheduler/app/services/scheduler_order_loops.py` 的 `POLISH_WINDOW_START` 里改
- 修复账号移除后，商品留在列表里删不掉的问题

### 自动回复

- 默认回复新增「已下单买家不回复」：买家已经下过单（不含待付款）就不再发，只给还没下单的人打招呼

### 界面

- 电脑端：左栏是图标加名称，多页的分区带第二栏目录，右边是正文；没有顶栏和标签页
- 手机端：底部标签栏，所有页面都能用
- 仪表盘只留今日概览、订单和账号明细、成交额趋势；有多个账号时，今日订单和成交额按账号分开列
- 只有一个账号时，数据分析自动选中它
- 发新版后打开就是新页面，不用强制刷新

### 去掉的内容

- 广告、公告、弹窗，以及交流群、公众号、赞赏码等推广入口
- 注册、找回密码、注册码、用户管理、充值、提现、结算、分销、公告、意见反馈、在线安装
- 主题配色、字体等个性化设置

## 快速开始

需要一台装好 Git、Docker 和 Docker Compose 的 Linux 服务器。

```bash
git clone https://github.com/Garmin-Lee/xianyu-auto-reply.git
cd xianyu-auto-reply
bash build.sh rebuild
```

首次运行会生成 `.env`、从源码构建镜像并启动。完成后打开 `http://服务器IP:9000`，用 `admin` / `admin123` 登录，**登录后先在「个人设置」里改密码**。

更新：

```bash
git pull --ff-only
bash build.sh rebuild
```

每个版本更新了什么，见 [Releases](https://github.com/Garmin-Lee/xianyu-auto-reply/releases)。

> 不要用仓库里的 `deploy.sh`、`deploy_remote.sh` 和 `update.sh`，它们会拉取上游的镜像，装上的是上游版本。

| 命令 | 用途 |
| --- | --- |
| `bash build.sh start` | 启动服务 |
| `bash build.sh stop` | 停止服务 |
| `bash build.sh restart` | 重启服务 |
| `bash build.sh logs` | 查看日志 |
| `bash build.sh status` | 查看状态 |

### 从上游版本换过来

数据库结构兼容，缺的字段启动时自动补上，账号、卡券、关键词和订单都会保留。换之前先备份数据库；换过来后只有管理员能登录。

## 功能概览

### 主系统

| 功能 | 简介 |
| --- | --- |
| 多账号管理 | 闲鱼多账号登录、状态管理、Cookie 维护与续期 |
| 自动回复 | 文本、图片、API 关键词、默认回复及商品专属回复 |
| AI 回复 | 按店铺提示词写一句短回复，连发的消息合并处理，发送前复核，拿不准就不回 |
| 在线聊天 | 多账号会话、买家和订单信息、消息收发 |
| 自动发货 | 卡券与虚拟商品发货、自动补发及发货记录 |
| 商品发布 | 素材库、地址库、AI 上架、单品与批量发布、定时发布及自动续售 |
| 订单与评价 | 订单同步、状态跟踪、自动评价及求小红花 |
| 商品采集 | 商品采集与监控 |
| 数据分析 | 曝光、浏览、订单等店铺数据 |
| 通知管理 | 多渠道消息、发货、账号状态及上新监控通知 |
| 安全设置 | 登录限流、账号锁定及 IP 限制 |
| 定时任务 | 系统任务间隔配置、启停、手动执行 |
| 日志查询 | 登录、邮件、安全、回复、发货、擦亮、发布与风控日志 |
| 远程接口 | Token 远程获取、账号查询、Cookie 同步、商品发布、订单及消息日志查询 |

### 返佣子系统

| 功能 | 简介 |
| --- | --- |
| 返佣账号 | 账号登录、状态管理与 Cookie 维护 |
| 选品规则 | 按规则选品并写入素材库 |
| 素材库 | 商品文案、图片、淘口令、短链、库存及发布状态管理 |
| 发布与删除规则 | 定时发布、删除返佣商品 |
| 补偿任务 | 商品 ID 回写、短链修复与卡券补偿 |

### 移动端

提供 Android 客户端，支持消息、订单、商品和账号管理。详见 [移动端说明](xianyu-mobile/README.md)。

## 技术栈

后端采用 FastAPI、SQLAlchemy、MySQL、Redis、Playwright 和 APScheduler；网页采用 React、TypeScript、Vite 和 TailwindCSS；支持 Docker Compose 部署。

## 更多配置

### 极验配置（可选）

极验接入参数见 [环境变量示例](backend-web/.env.example)。Docker 在原部署目录的 `.env` 配置，远程数据库部署使用 `.env.remote`。源码和桌面启动器使用 `backend-web/.env`，返佣子系统使用 `promotion/backend/.env`。未配置的项沿用原默认值。修改后重新创建 Docker 应用容器，或重启对应的源码服务。

### 直接运行源码

准备 Python 3.11+、Node.js 18+、MySQL 8 和 Redis，克隆仓库。以下命令以 Linux / macOS 为例。

1. 分别将 [Backend-Web](backend-web/.env.example)、[WebSocket](websocket/.env.example)、[Scheduler](scheduler/.env.example) 的 `.env.example` 复制为同目录下的 `.env`，已有文件保留。填写相同的数据库及 Redis 连接信息，提前创建数据库；服务间 URL 按实际地址填写。三个服务的 `STATIC_DIR` 指向同一绝对目录，Backend-Web 与 Scheduler 的 `BACKUP_DIR` 也指向同一绝对目录。MySQL 的 `max_connections` 应覆盖所有服务连接池上限并预留管理连接，单实例默认配置建议不少于 4000。
2. 为三个后端分别打开终端，进入 `backend-web`、`websocket`、`scheduler` 目录，各执行一次：

   ```bash
   python -m venv .venv
   source .venv/bin/activate
   python -m pip install -e .
   ```

   Windows 激活命令为 `.venv\Scripts\activate.bat`（CMD）或 `.\.venv\Scripts\Activate.ps1`（PowerShell）。

   在 WebSocket 的虚拟环境中安装浏览器：

   ```bash
   python -m playwright install chromium
   python -m patchright install chromium
   ```

   Linux 缺少浏览器系统依赖时，使用 `python -m playwright install --with-deps chromium`。

3. 在各服务终端执行 `python main.py`，先启动 Backend-Web 并等待数据库初始化成功，再启动 WebSocket 和 Scheduler。
4. 在仓库根目录打开另一个终端启动网页：

   ```bash
   cd frontend
   npm ci
   npm run dev
   ```

   默认访问 `http://127.0.0.1:9000`；后端地址不同则在 `frontend/.env.local` 配置 `VITE_BACKEND_SERVICE_URL`。

更新直接运行的源码时，在仓库根目录执行 `git pull --ff-only`。在三个后端的虚拟环境中重新安装 Python 依赖，在 WebSocket 的虚拟环境中重新执行浏览器安装命令。然后在前端目录执行 `npm ci`，再重启四个进程。有本地修改时先保存或合并修改，保留已有 `.env`。

商品搜索和数据罗盘采集通过内部 HTTP 调用 WebSocket，更新时将 Backend-Web 和 WebSocket 升级到同一版本。

主系统的表结构和初始数据统一由 Backend-Web 在启动时检查并补齐。升级时先更新并等待 Backend-Web 初始化成功，再启动同版本的 WebSocket 和 Scheduler。首次为历史量较大的自动回复日志表补齐索引时，建议安排在低峰期。

### Docker 访问配置

Docker 前端默认绑定 `0.0.0.0`，端口由 `FRONTEND_PORT` 配置（默认 `9000`）。在云安全组和服务器防火墙放行对应 TCP 端口后，可直接访问 `http://服务器公网IP:9000`，无需域名。后端不发布宿主机端口。

如果只通过同机 Nginx / 宝塔反向代理访问，部署或更新前在 `.env`（远程数据库部署用 `.env.remote`）中设置 `FRONTEND_BIND_ADDRESS=127.0.0.1`，然后重新创建应用容器。这种模式保留反代传来的客户端 IP；公网直连模式只使用容器收到的连接地址。在宿主机实际代理 `location` 中配置：

```nginx
proxy_pass http://127.0.0.1:9000;
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Real-IP $remote_addr;
proxy_read_timeout 86400s;
```

代理端口与 `FRONTEND_PORT` 保持一致。公网使用时，将 `FRONTEND_PUBLIC_URL` 配置为实际的公网 IP 加端口或域名地址；直接运行源码时还需检查 `BACKEND_WEB_PUBLIC_URL`，以确保文件和提货链接可访问。

### 返佣子系统

返佣子系统单独运行：将 [推广后端配置](promotion/backend/.env.example) 复制为同目录的 `.env` 并填写与主系统相同的数据库、Redis 及共享静态目录；在 `promotion/backend` 创建并激活虚拟环境，执行 `python -m pip install -e .` 和 `python main.py`。另开终端在 `promotion/frontend` 执行 `npm ci` 和 `npm run dev`，默认访问 `http://127.0.0.1:9001`。

## 许可证

本项目采用 [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE) 开源协议。

**⚠️ 禁止商业用途：本项目仅供学习研究使用，严禁任何形式的商业用途。**

## 免责声明

本项目仅供技术学习和研究使用，使用者需自行承担使用风险。请遵守相关平台的使用条款和法律法规。

- 本项目不对使用本系统造成的任何后果负责
- 请勿用于违反闲鱼平台规则的行为
- 请勿用于商业用途
- 使用本系统可能存在账号风险，请谨慎使用

## 🧸 特别鸣谢

感谢上游项目 **[zhinianboke/xianyu-auto-reply](https://github.com/zhinianboke/xianyu-auto-reply)**，绝大部分核心功能都来自它。上游还参考了以下开源项目：

- **[XianYuApis](https://github.com/cv-cat/XianYuApis)** - 提供了闲鱼API接口的技术参考
- **[XianyuAutoAgent](https://github.com/shaxiu/XianyuAutoAgent)** - 提供了自动化处理的实现思路
- **[myfish](https://github.com/Kaguya233qwq/myfish)** - 提供了扫码登录的实现思路


感谢这些优秀的开源项目为本项目的开发提供了宝贵的参考和启发！
