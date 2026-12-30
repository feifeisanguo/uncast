# 字段、单位与旧名迁移 · v2.1

## 命名与算术边界

- 领域字段、参数与函数用 lowerCamelCase，结构体用 UpperCamelCase，固定枚举码与常量用 UPPER_SNAKE_CASE 或已声明的枚举字面量。标识写 `cityId`、`unitId`、`seatId` 等；集合写复数或 `...Ids`。同义字段只存一个值。旧符号限历史索引、中文简称、显示文案，不作为持久字段。
- `*Permille` 表示倍率或增减值千分数，1000 是一倍；`*Weeks` 为持续时间，`*WeekIndex` 为绝对时点；`weekIndex`、`monthIndex` 从 0 开始，`weekOfMonth` 取 1~4，`month` 取 1~12，`year` 从 1 开始。`seq` 为单席位递增序号。距离与周数不是一个单位。
- 币、粮各自以 1 个标准单位入账，不自动兑换；兵、伤员、人口按人，地形距离按格，路线按路径成本，移动按行动预算点；日历时间是游戏周，联机等待单位是现实秒，二者不换算。布尔转数值时仅真为 1。
- 所有结算使用整数。`roundDiv(n,d)=sign(n)×floorDiv(2×abs(n)+d,2×d)`，正负恰半均远离零；`floorDiv` 向负无穷取整，`ceilDiv` 向正无穷取整。三者要求 `d>0`。例：`roundDiv(-5,2)=-3`、`ceilDiv(-5,2)=-2`。中间值先扩宽；拒绝溢出、除零、缺字段、未知单位。只在明确标出的步取整，未标则最终一次半入；周产分配、行动上限、移动预算、离心明确例外。
- 旧档迁移必须结合对象类型与版本，不按单字母全局替换；例如 `City.M` 与 `Officer.M` 分别映射为民心与功绩。无来源类型或旧档已丢失量纲，返回 `AMBIGUOUS_LEGACY_FIELD`，不得推测或覆写旧快照。

## 旧名 → 唯一字段

| v2 语境 | v2.1 字段 | 单位 / 取值 |
|---|---|---|
| 内核 S、I、M、C | `previousState`、`canonicalIntents`、`activeManifest`、`coefficientSnapshot` | 状态、规范意图集、有效清单、系数快照 |
| 创世 WorldSeed、随机档位 | `worldSeed`、`randomProfile` | 不可变输入；zero / low / full |
| Q、W、T | `factionQuota`、`cityWorkOrder`、`tacticalReserve` | 势力季额度、按城分账的任务信、势力季预备点 |
| WAL 额度、可用 | `weeklyActionLimit`、`weeklyActionsLeft` | 席位每周上限、余量，不用上限字段表示余量 |
| 政治 M、V、C | `politicalMerit`、`voteWeight`、`governmentClarity` | 有符号功绩、票权、清明度 0~100 |
| 声名 F、忠诚 | `fame`、`loyalty` | 声名点、忠诚 0~100；只可投影线索 |
| W0、W_new（识人） | `initialHalfWidth`、`clueHalfWidth` | 属性区间半宽；阶段编号 W0 不作变量 |
| 城市 A、C、M、O、D、Cu | `agriculture`、`commerce`、`cityMorale`、`citySecurity`、`cityDefense`、`culture` | 0~100 分；不与部队 morale 混用 |
| 城市 P | `populationPersons` | 原千人输入 ×1000；UI 才换算千人；现役口径见 ECO-002 |
| 城库 Gc、私库 Gp、行市 I | `cityGold`、`privateGold`、`marketIndexPermille` | 金、金、千分指数；粮食不是金 |
| 细作 D、E | `espionageAcquisition`、`espionageExposure` | 获取度、暴露度 0~100 |
| 治理 D、E | `routeWeeks`、`governanceEfficiencyPermille` | 传达耗周、250~1000；无路单独标记 |
| base、T、S、X、B | `distanceBasePermille`、`pathPermille`、`safetyPermille`、`executionPermille`、`localPermille` | 五个同尺度因子；执行能力另为 `executionAbility` 0~100 |
| 真空、离心 | `governanceVacuum`、`vacuumWeeks`、`alienation` | 标志、0~4 周、0~100 分 |
| 所属方 | `militaryControlId`、`administrationId`、`legalOwnerId` | 军事、行政、法理；禁止新建混用三义的城池 ownerId |
| 训练、履历、兵力 | `training`、`battleCount`、`troopCount` | 0~100、有效实战次、人 |
| 移动、战力倍率 | `movementPermille`、`combatPermille` | 不得用一个素质系数兼任两列 |
| 士气、指挥、逆势 | `morale`、`command`、`adversityPermille` | 前两项 0~100，后一项为独立倍率 |
| 赴任 startWeek、etaWeek | `startWeekIndex`、`etaWeekIndex` | 绝对周，跨年不归零 |
| 事实、归因、证据 | `eventId`、`actorId`、`confidence`、`establishedWeekIndex` | 未明时对外无主体字段；确证时间非事发时间 |

## Draft 2 增量

| 字段 | 类型与写权 |
|---|---|
| `sideWave` | 正整数，从 1 开始的战场行动方次；同周不同场的相同方次共同仲裁 |
| `rationLineId`、`groupId` | 权威内部稳定来源号、规范供给组键；合编不覆盖来源，军团号不参与抢粮排序 |
| `needMilli`、`paidMilli`、`shortfallMilli`、`wasteMilli` | 非负整数毫粮，1000 毫粮=1 粮；仅分账，库存仍按整粮。源线欠付判定不取决于子队编号 |
| `damageCarry` | 约分的有符号有理数 `{numerator,denominator}`，分母正；精确存取，不可转浮点。旧版回放沿用旧规则；新配置必须从明确的零余量边界开始 |
| `routed` | 溃走兵员数（人），不属于可战在列，也不计作死伤俘或逃兵 |
| `publicationEligible`、`releasePhase`、`releaseMonthIndex` | 首次可公示许可、阶段 W5/C4、绝对月（从 0 起）；无许可时后两项为空，与私人确证时点分列 |
| `publicFactId` | 仅依据已授权事实分配的公开引用，非业务原键，不公开内部映射 |

## Draft 3 增量

- `interimHolderId: CharacterId?` 只在无正式三权的无主城军管记录中表示在野暂控；连续段由城市、人物、开始周共同识别。不得把人物 ID 当势力 ID 或用暂控开通城库。
- `offerId: Id` 与 `seatId` 绑定季末私有候选，`C5a/C5b/C5c` 是同一个 C5 内的子步。重试读取原候选、牌序和锁答，不额外占正式投影序号。
- `serviceBatchId: Id` 为军籍批次；分池、父子批次与参战集合保存在权威快照。`episodeId: Id` 为一次离队经过，领取恢复凭单时校验原批次与离队号，换令不得二次领人。`routed` 只有经收拢转籍才重新计入在列。
- `executionPermille` 是内部 300~1100 子因子，`governanceEfficiencyPermille` 才是 250~1000 最终值。先验合法路径，再算子项，最后夹限。G03/G04 属于算子测试而非可达域证明。

**迁移例**：旧城 `{P:80,M:62,D:40,C:50}` → `{populationPersons:80000,cityMorale:62,cityDefense:40,commerce:50}`。旧表 `20%` → 增量 `200`，若用最终倍率则为 `1200`；两者不可互换。
