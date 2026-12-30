# 系数目录 · v2 §14 的替代索引

`CoefficientSnapshot = {rulesVersion,profileId,entries:[{key,unit,value,sourceRule,status}]}`。键按命名空间唯一，打包时从下表与所指的唯一明细表取值；示例计算不构成第二份配置。未决参数没有默许值。试算配置不得默认为发行参数。数值修改只能随创世或新纪元固化。

| 键 | 值或定义位置 | 单位 / 注意事项 |
|---|---|---|
| core.fixed | 1000 | 定点基准 `FIXED`；[除法](units.md) |
| calendar.weeksPerMonth / monthsPerQuarter / monthsPerYear | 4 / 3 / 12 | 绝对时间不在换年归零 |
| modifiers.sameDimension | 500~1500 | 最终同维倍率；[独立量与例外](../contracts/kernel.md) |
| authority.pools / authority.roles | [ROLE-001–005](../rules/02-role-and-authority.md) | 角色基础、能力上限、设施、局势与四池；按当周上限算并发，不按剩余预算 |
| politics.merit / politics.vote | [ROLE-007–008](../rules/02-role-and-authority.md) | 名号票权增量上限 150‰；票权与历史功绩分开存 |
| governance.factors / governance.alienation | [GOV-001–003](../rules/03-governance.md) | 五因子分母为 FIXED⁴，畅通/折损/迟滞下界 850/650/400；隔绝最低 250 |
| city.production / market.range / loan.interest | [经济表](../rules/04-economy.md) | 月产、700~1400、20‰ 月单利；额外试算见原规则标签 |
| information.width / information.attitude | [情报表](../rules/05-information.md) | 线索与态度只改视图；无权改真实忠诚 |
| diplomacy.penalty / diplomacy.credit | [外交表](../rules/06-diplomacy.md) | 按责任事实去重与上限处理 |
| battle.movement / battle.quality / battle.counter | [战斗表](../rules/08-battle.md) | 移动与战力分列，以分册明细为唯一值；兵种、地形、战法由包提供 |
| trial.d2.ration / trial.d2.hunger | 30 粮/千人/周（样例） / 基础士气 −6 | 同源总需上取整，额满不罚；战斗内外同周同组只扣一次 |
| trial.d2.damage / trial.d2.carry | 100‰ / 同场同阵营同目标同兵损池有理余量 | 试算项；先手、交替与同时执行是实验对照，不能热换 |
| siege.levels / siege.attrition | [WAR-006–008](../rules/07-war.md) | 包围度 40/60/80；周损耗不能与战斗重复扣 |
| war.adversity | R1/R2/R3/R4：850/700/550/400 | 独立千分倍率；不因经过普通维度封顶而提升 R4 |
| war.successFame | R1/R2/R3/R4：1300/1500/2000/2500 | 成功才应用；守方获得下季城防 +100‰，同源不重领 |
| character.riskDecay | 2000 → 1500 → 1200 → 1000 | 险途递减；连续计数的重置条件未定，不与逆势无声明叠乘 |
| campaign.limit / battle.stalemate | 每战区每月 1 场主线派生 / 30 回合 | War 本身无硬时长；触发僵局不等于自动攻方胜利 |
| audit.window / plugin.cooldown | 24 周 / 12 月 | 转让不清空暗查次数，跨纪元不重置追查窗 |
| network.turnSeconds / graceSeconds | 180 / 60 | 现实秒，不参与游戏周运算 |

## 发布前检查

1. 缺必填系数、单位不符、同名不同值、引用不存在，均拒绝加载。禁止把示例数字当作加载失败时的替代值。
2. 运行时绑定 `profileId`；例如 `trial-v21` 可以试算战斗和人口，但不代表 v2 存档可以在原纪元静默套用。
3. 变更时先定位所属规则，再检查依赖该数值的验收向量。原 v2 §14 的老兵、精锐移动系数与正文冲突，不能作为导入来源。
