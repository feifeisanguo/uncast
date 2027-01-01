# 未落 Uncast · Draft 4 统一模拟内核

这是 **Bun 1.5.0 + TypeScript 7.1.2（原生 tsc，strict，`target: ES2026`）的确定性内核与可单机、局域网联机的 Web 策略游戏试玩版**，不是游戏发行版。`package.json` 与唯一 `bun.lock` 精确锁定编译器版本；`bun run typecheck` 单独执行真实类型检查，不将其视为 Bun 运行时附带的语法处理。目标是先让领域规则进入同一个确定性阶段调度器，再以同一输入、锁、事件和快照约束未来 Rust 实现。

协作者从 [AGENTS.md](AGENTS.md) → [架构决策](docs/architecture.md) → [插件规范](plugins/AGENTS.md) → [规则总表](docs/rules/00-overview.md) 开始。规则仍为 v2.1 Draft 3 的 117 条规格；Draft 4 是实现轮次，不表示 117 条全部完成。

## 黄巾之乱 · 184 年 2 月

创建单机或联机房间时可选**历史长局（试验，360 月）**或**原版短局（36 月）**；加入者沿用房主创建时锁定的模式。两者均保留连续两月法理占六成的提前胜出条件。历史开局 237 人在世，803 人纳入年表。按名册年份登场与死亡，死亡月份、演义死因、继任和初始驻防是本局模拟，不是史料结论。

- 人物志看已登场名录、本军、史传与志向；城池 → 驻军 → 地方推举可换将。移驻后同城两将可在「师承与培养」授业。主将和主公分别交接，不能靠换将换掉人类席位。
- 月令 → 工艺 → 研习，择一链研究；周令 → 工艺 → 军备，按解锁、产地、设施、开放通路、府金与驻军编练。小沛首研「轻舟操桨」四周后可造走舸。同城可调舰，不会复制船队。
- 本机单机对局可在顶部导出完整存档，重启服务后从大厅导入继续；存档是私人备份，不含浏览器凭据，不写服务器磁盘，不能用于接管联机房间。参见[单机存档](docs/validation/save-files.md)。
- 20 种原表特技会在历史局中随实际任职生效，覆盖训练返金、城市收益、研发、说破与十一项战斗条件；[特技对照](docs/validation/era-talents.md)列出全部触发条件与拒绝边界。
- 周令可在「重臣」中任命丞相、军师，十四个原表重臣特性分别进入都城收益、研发、军备、后勤与接战；[重臣规则](docs/validation/era-ministers.md)。
- 历史长局单机可切换「人物」，从 228 名开局非主公人物中选择。在「人生」处理[生涯](docs/validation/career.md)、[家门](docs/validation/household.md)与[际遇](docs/validation/bonds.md)。主公同样可成家、立嗣。亲缘是局内演义，不是史料。
- 周令 → 工艺 → 舰队指挥：可在合资格港口分船或独立建造，按相邻水路航行、装卸粮、维修、封锁或撤封。已交战的驻军不能造船、分船或解封。
- [142 项战法](docs/validation/era-arts.md)逐名配置。强攻、齐射、固守、鼓舞为基础分类，具体触发与效果见各项说明；不是所有战法都能在 184 年开局取得。
- [长局说明与验收](docs/validation/historical.md) · [名册与交接](docs/validation/era-life.md) · [工艺与军备](docs/validation/era-works.md) · [接战修正](docs/validation/era-combat.md)。

安装锁定依赖后 `bun run dev`，在主菜单选「黄巾之乱 · 六十城」。九势力首领任选其一，未选席由 AI 控制。推荐首次选黄巾：月令可空过；周令在巨鹿点张角 → 中山 → 攻城 → 确认并结束本周。可在巨鹿驻军的「战术方针」同时拟定「持续进攻」。临阵手令优先，没有手令时沿用有效方针，无方针则维持；仍须确认当前窗口。清场后继续过周，破门与市街战自动推进，看军控图，再等月结核对法理。每月四周，季末选命途。连续两月法理占 36 城或以上提前胜出，否则按所选剧本期限以城数结局，可并列。

- 右侧卷轴可收起；窄屏改为下方卷轴。操作点一次选中、再点取消，同队命令或同城方针可直接替换。单条命令在底部确认，多条和空过另有核对。左下角可切势力、行政、军控、补给，筛选不同道路，按城名/地区定位。滚轮、双指或加减号缩放。城域色块按邻近城市绘制，非实测边界；[水陆、山道和渡口分类](docs/validation/road-atlas.md)在原版短局只影响展示；历史长局还用于军备产地和接战适配，不改变基础通行权。
- 同机双人请开两个独立浏览器配置；异机同网由房主运行 `bun run lan --host <本机内网IPv4> --port 5180`，所有人访问同一地址。创建房间 → 私下分享房间码 → 加入房间，选不同席位 → 房主开始。单人不限时，多人按窗计时。参见[联机说明](docs/validation/commons.md)。只适合可信局域网，不要做公网转发。
- 单机和联机均为服务端内存局；同浏览器刷新可恢复，切换房间会替换原席位绑定。服务退出或房间过期会丢失内存进度；本机单机可导入先前导出的同规则存档。地图公开城名、路网与法理，军情和物资按席位裁剪。
- [剧本来源与试验参数](docs/validation/chronicle.md) · [人物志](docs/validation/register.md) · [战术 AI](docs/validation/field-orders.md)。联机以势力主参与，历史单机另有已登场人物开局；无归属城以地方守军表示，原表缺失的兵粮和道路等单列试玩数值。没有把史料图鉴当作实时情报。

## 主菜单与剧本

`bun run dev` 打开主菜单，选择「进入教学局」亲自下令，选择「巨鹿来令」以刘辟身份答复张角军令，或选「渡口断粮」「九粮守城」「列城推演」观看只读史卷。只读模式可切换标准供给与加重粮耗，从开局逐周查看到月末，不消耗教学周令。详见[剧本与投影验收](docs/validation/atlas-web.md)。

## 试玩「巨鹿来令」

主菜单选择「巨鹿来令」。第一周末收到张角军令，可选奉令、请命或抗命；核对后送交，第二周看正式结果。奉令只授本队守军查看权限，不授城政；请命进入待评定，抗命留下记录，本局不结算月末追责。它是独立的内存人物短局，不是完整 184 年剧本，详见[人物短局接入与验收](docs/validation/mandate-web.md)。

## 试玩「孤城待援」

在根目录安装锁定依赖后运行 `bun run dev`，打开终端给出的本机地址。若端口 5173 已被占用，关闭占用它的服务，或执行 `bun run dev --port 5174` 换端口。首周从 A 城运 12 粮到 C 城，其余三周选维持；也可四周都维持，月末另开一局作比较。先编辑、核对，再确认本周输入；看周报中的发运、到货与实领，别把空库直接当作欠付。

`bun run dev` 用 Vite 内存构建，仍由 Bun 同源服务提供页面和 API。改动 `web/` 源文件后刷新页面即可重新构建；不是 HMR，未提交草稿不会跨刷新保存。`bun run build` 输出 `dist/web/`，单独打开静态文件无法下令。

这是独立单席、单月、内存会话。教学局显式以势力主身份创世，清除脚本预置运粮令，不改原版 `relief`；「巨鹿来令」使用另一个服务器内存会话，不共享补给或答复进度。不支持保存到磁盘、跨设备恢复、多人联网或逐单签收。参见[界面基线](docs/design/README.md)和[接入说明与验收](docs/validation/relief-web.md)。

## 从项目根目录运行

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build
bun run verify
bun run simulate
bun run simulate --scenario season --months 3 --trace
bun run simulate --scenario dockyard --steps 12
bun run simulate --scenario founding --preset anchored --months 3
bun run simulate --scenario almanac --preset weather --months 3
bun run coverage
bun run simulate --scenario reserve
bun run simulate --scenario reserve --preset heavy
bun run simulate --scenario relief --trace
bun run simulate --scenario campaign --months 4 --trace
bun run simulate --scenario field-care
bun run simulate --scenario conquest --preset chronicled --trace
bun run simulate --scenario exchange
bun run simulate --scenario court --months 3 --seat commander
bun run simulate --scenario frontier --trace
bun run simulate --scenario weather --preset weather
bun run lab --cities 12 --people 72 --factions 3 --months 12 --seed d4.test --repeat 2
bun run simulate --seat observer
bun run simulate --lock
```

`verify` 仅在 Bun 1.5.0 下运行 strict 类型检查（TypeScript 7.1.2，`target: ES2026`）、Bun 测试、依赖边界扫描、54 组剧本与预设组合重复执行和 12 月恢复对照；不再调用 Node.js 或 Deno。`tsconfig.json` 的 ES2026 只影响类型检查编译目标，运行与验收统一使用 Bun。边界扫描只是静态提示，不等于安全隔离。浏览器使用 Vue 3、PixiJS 8；Vite 与 Vue 插件仅构建表现层，内核不依赖它们。`bun run typecheck` 先用 TypeScript 7.1.2 检查内核和宿主，再用 `vue-tsc` 与专用的 TypeScript 6.0.3 别名检查浏览器及 Vue 模板。

| 输入                                    | 对照（无特别说明为 standard）                                                                           |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [ford](scenarios/ford.json)             | 两路相继中断又恢复，不自动运粮；C 城 100→96 人，逃 4，士气 46，离心 19→24                               |
| [reserve](scenarios/reserve.json)       | 同样战况，C 初粮 9，第三周足付恰好吃完，末士气 64、在列 100；换 heavy 耗率后 96、58                     |
| [relief](scenarios/relief.json)         | 线路不封，第一周派 12 粮，第三周入库；末 C 库 6、100 人、士气 58                                        |
| [skirmish](scenarios/skirmish.json)     | 相邻敌对城兵种有克制，攻击令耗 1 WAL；W4 攻方枪击骑后遭反击，91/88 在列，死 3/4、伤 6/8，100 人军籍守恒 |
| [veteran](scenarios/veteran.json)       | 连续两周接战，幸存主动批次从常规升老兵；末在列 83/77、累计阵亡 5/7、伤 12/16                            |
| [campaign](scenarios/campaign.json)     | 一次持续令，第一月末双方在列 71/58、尚未授记。跑满四个月可见第 13 回合战终                              |
| [field-care](scenarios/field-care.json) | 单轮后照护 6/8 名伤员，北方另休整一周；第四周 W0 在列 97/96，士气 57/70                                 |
| [conquest](scenarios/conquest.json)     | 先清守军、再拆门、再判市街；月内变军管，C1 移交行政与法理，C6 可见                                      |
| [exchange](scenarios/exchange.json)     | 追击后 3 死 6 伤 2 俘、89 溃；赎金 15，另训 100 人，第四周返队 91 人                                    |
| [frontier](scenarios/frontier.json)     | 空脚本，两名自动席按各自视图生成混编远射、征兵指令                                                      |
| [court](scenarios/court.json)           | 双向停战，调查与延迟公示，第二月扣信义，第三月私有选答                                                  |
| [season](scenarios/season.json)         | 八域同开；三个月内退役、再征、履约、行军、战斗、撤离、季末选答                                          |
| [dockyard](scenarios/dockyard.json)     | 地域、整组设施和科技准入；55 人整单扣 10 金、1 信                                                       |
| [founding](scenarios/founding.json)     | 在野暂控两次月结、100 人自立、周界授职                                                                  |
| [almanac](scenarios/almanac.json)       | weather 预设，full 档整季行市与命途使用登记点                                                           |
| [weather](scenarios/weather.json)       | 仅搭配 weather 预设试运行 full 档私有天气观测，未注册随机系统拒绝加载                                   |

`--input <文件>` 使用自定义 [Script](protocol/schema/script.schema.json)，替代 `--scenario`。`--months N` 从当前游标再推进 N×39 步，`--steps N` 按阶段步进，两者互斥。无参数初跑 1 个月，恢复默认 0 步。原型每份档案最多重演 39000 步，面向小样本验证。大档恢复成本随历史增长。

```sh
bun run simulate --steps 19 --save checkpoint.json
bun run simulate --resume checkpoint.json --steps 20 --trace
```

只有显式 `--save` 才建文件，已存在则拒绝覆盖。存档保留创世、脚本、锁、提交和游标，从头重演校验，非增量数据库。月内任意阶段可恢复；未完成候选不发布，重放重建。换预设恢复会被拒绝。`--trace`、`--lock`、默认全局摘要及存档都属开发端，不向玩家提供。`--seat` 是固定阵营的最小只读投影演示，不是认证机制；测试输入是可信场景，不允许客户端提交任意世界事实。摘要用于一致性检查，不证明来源可信。

## 插件与贡献

- `plugins/*/manifest.json` 是唯一发现入口，目录无功能分区；每个清单必填 `description`，为非空单行文本（≤1000 码点、首尾无空白），供人了解用途，不参与授权。`harvest`、`quartermaster`、`siege`、`administration`、`skirmish`、`field-care`、`initiative`、`tactics`、`policy`、`paths`、`regimes`、`siege-methods` 组成 [standard](presets/standard.json)；[heavy](presets/heavy.json) 改选 `heavy-rations` 实现同一 `military.ration` 契约，千人周粮 30→40。用 `--lock` 查看实际拓扑、精确版本、内容摘要和绑定。未选包也会被检查基本合法性。
- 新增一个供给组合：以 [quartermaster](plugins/quartermaster/manifest.json) 为格式参考，在插件根目录创建同级独立目录，设置唯一 id、精确版本和独立 JSON，调整 `grainPerThousand`；新增预设替换原提供者和 binding，运行 `bun run simulate --scenario reserve --preset <新预设>`。既有执行槽不需要改内核名单，两个供给槽实现不能同时启用。
- [清单 Schema](protocol/schema/plugin.schema.json) 说明元数据与 `$defs`；[运行协议](protocol/model.ts) 和 [输入校验](protocol/validate.ts) 另做身份与引用检查。只允许已实现的 L0 操作、L1 私有观测登记、L2 自有计数字段与 L3 固定边界声明。依赖版本精确匹配，不自动下载，不读取任意执行脚本。规则目录、历史试算和实际代码的职责见 [架构](docs/architecture.md)。

- [chronicled](presets/chronicled.json) 选择 field-journal，仅汇总提交窗口允许的事件；[weather](presets/weather.json) 选择 weather-watch，按登记表记录天气。均为声明式数据，不执行外部脚本。

- [anchored](presets/anchored.json) 绑定 era-anchor，固定时钟契约，不允许动态执行代码。跨纪元封印、SQLite 与有限热换见[存档示例](docs/validation/d45-era.md)。

## 当前模拟内核 d4.11

- 不启用可选领域也按 W6/C6 发布授权历史。信义每势力每月只有一份实扣总额；案件与外交共享上限，C4 首准在次月沿用公示编号补依据。见[结算与投影回归](tests/credibility.test.ts)、[基础历史回归](tests/history.test.ts)。

- W6/C6 只把绑定、授权范围与序号写入[投影头](protocol/schema/visibility-head.schema.json)。席位事件页与已关闭的旧季命途组在会话侧保留，存档按原始阶段重演恢复。`projectEvents(session, seatId, after)` 延续原有投影接口。
- `bun scripts/profile.ts --people 1448 --months 60` 输出 50 城八域逐阶段耗时、复制统计与逐月体积；可选 `700` 席和 `1/3/12/36/60` 月，或 `--smoke` 轻验。见[长期实测](docs/validation/d410-profile.md)。

- 可独立替换[城市方针](plugins/policy/gameplay.json)、[命途牌组](plugins/paths/gameplay.json)、[政体准入](plugins/regimes/gameplay.json)和[攻城目录](plugins/siege-methods/gameplay.json)。[reform 预设](presets/reform.json)是显式对照，一包绑定四槽，不能改变核心权限和战斗解析。试跑 `bun run simulate --scenario policy-trial`，再追加 `--preset reform`：同城发展档月粮 480 / 520。
- `bun scripts/scale.ts` 运行 50 城两档基础负载各 12 个月；加 `--full` 运行同规模八域 3 个月。两档均比较独立进程的正序、反序与恢复。见[测量记录](docs/validation/d49-scale.md)。

- 领域写集、读授权与插件边界见[架构](docs/architecture.md)。`standard` 默认组合[先机权重](plugins/initiative/gameplay.json)与[战术目录](plugins/tactics/gameplay.json)，`fieldcraft` 改用[双槽包](plugins/fieldcraft/gameplay.json)。同一个 `initiative` 剧本执行 `bun run simulate --scenario initiative --steps 19` 和追加 `--preset fieldcraft` 对照，首轮分别为 900/910、900/900。缺少启用玩法的绑定会拒绝创世。
- `bun test tests/slices.test.ts tests/queries.test.ts tests/gameplay.test.ts` 检查局部复制、跨域查询与换包。

- [争先与交替差分](docs/validation/d47-initiative.md) · [117 条规则与 44 个黄金用例证据](docs/validation/d46-coverage.md) · [早期八域范围](docs/validation/d4-5.md)。只做 Bun + TypeScript，Rust 保留为远期目标。主剧本与教学切片共用同一内核，各自开局和绑定席位。
- 通过脚本 domains 显式开启 economy、intel、life、politics、registry、tactics、treaties、war。旧剧本可以重新创世；d4.11 拒绝 d4.10 及更早的单版本快照，不改写旧档。各域进入同一周月提交和恢复流程，不另建独立模拟世界。
- 运行 `bun run simulate --scenario initiative --months 8` 检查首轮争先与后续交替。新试验由 `genesis.initiative` 显式开启；未配置时保留固定攻先历史对照。
- [本机多人房间与截止窗口](docs/validation/d45-room.md) 需宿主提供独立席位绑定，仅回环，不对外部署。[离线批量实验](docs/validation/d4-lab.md) 仍用于基础负载对照，不代表每个席位均独立战略决策。
- [d4.4 记录](docs/validation/d4-4.md) 和更早版本仅为历史依据，功能范围以本版实测为准。
