# 历史预设 · 研究、造舰与专兵编练验收

适用显式 `content.era`，沿用 ECO-006、ECO-012–014、ROLE-001/003、WAR-001、VIEW-001。历史包与旧预设分锁；不迁移既有世界，不允许以订单补装配置。创世在 `startup` 之后调用 `initializeEraWorks` 一次，既有研究、重复安装和非六条三级链拒绝。可玩势力分别持有 18 个 `tech` 节点，未选时代包不追加状态和投影字段。

## 命令与账本

- M4 `study` 保留原签名，历史模式只接受本席有效君主的 `original`，需要上次授权和当前三权的交集。每势力限一项，前置须已解锁；不接受 `techNode`、外来材料或仿效参数。W5 沿既有时钟推进；100 学力、每周 25 → 25、50、75、100，第四周解锁。重复 W5 不推进。
- W0 `equip(cityId,unitId,gearId)`、`transferFleet(unitId,targetUnitId)` 各 1 WAL。校验当前角色、三权、本方驻军、军籍、锁和在列兵力。造舰或编练另需未受围、真实完好训练设施、本方科技、指定产城和相邻开放的对应类别道路。`training` 为战术参数，不回写军籍。价格取冻结目录；`move` 从府库可用金一次实扣，同额记账及负 `delta.gold`，不动私库、居民、士兵或他域。宿主核验整批预留及 WAL，失败丢弃候选。
- 单位各限一支舰队、一项专兵资格。以 `(seatId,intentId)` 标识签发；调拨只迁移同城两支合格军队间的原舰队记录，不转资格，不重新定价。W5 校验每支签发只存在一次、槽位不重复；无在列兵员、实体消失或异主即销毁，不返金，不因同 ID 后续归队而恢复。物资事件 `gearEquipped`、`fleetTransferred`、`gearLost` 不直接公示。

## 接入与断言

经济域执行读取现有 `cities/controls/units/rosters/seats/roads` 和 `lockedIds/besiegedIds`；`equip` 需分离城市写集。投影另需 `units` 和宿主传入当前可信席位、裁剪可见范围（若传 `seats`，额外核对绑定）；可通过 `worksAccess(seatId,cityId,unitId?)` 收窄执行与投影。`eraEquipment` 仅供可信战术查询，返回深冻结副本。`works` 不含敌方进度、军备明细、签发号或付款人。

`bun test tests/era-works.test.ts tests/economy.test.ts`：独立三城向量，500 府金锁 321 时不能造价 180 的船；解除后 320，另编练 160 后 160，调舰后仍 160。双造同槽整批拒绝，账本、军籍与 WAL 均不变。另测错误身份、越城、断路、设施毁损、三权分裂、调拨目标被锁、覆没再归队和旧世界隔离。脚本 Schema、真实包注册、房间战斗及整档恢复由宿主集成验证。
