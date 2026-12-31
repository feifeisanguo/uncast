# Draft 4.6–4.11 · 非界面规则与黄金样例独立核对

清单逐项对齐[规则总表](../rules/00-overview.md)的 **117 条定义**与[黄金表](golden-cases.md)的 **44 个向量**。这是清点分母，不是通过数。根目录运行 `bun scripts/coverage.ts` 查索引，`--operators` 运行内核启动前的探针，`--probe` 运行全部直接断言。预期来自规格，不由首次输出定标。

## 口径与限制

规则分册链接按编号定位七字段。源码列指向声明；有实现指核心行为有执行主体，部分指切片、接入或联验不完整，缺口只定位相邻边界，仅规格未定位执行主体。均非全条通过。八个可选域 economy、intel、life、politics、registry、tactics、treaties、war 均已注册，按剧本启用。`tests/season.test.ts:18` 检查八域同开、跨季15次提交、输入反序与恢复，不等于44例端到端验收。

黄金范围按断言而非同名分级：**提交**是本脚本检查的内核发布结果，**算子**是直接生产函数断言，**规格**是扫描器本身的正反例。**集成**引用实际进入内核或存档的测试，**领域**引用域内或函数级黄金参数测试；二者均不由脚本执行。**局部**仅有子断言、参数差异或分段证据；**未验证**无对应断言。只有成功输出的 directProbes 表示当次执行，局部探针不升级整例。测试另跑 `bun test`。

扫描核对编号全集、标题、分册、七字段、类型签名、指定阶段及源码声明和测试行；不能自动判定语义或调用关系。房间提交揭示见 `tests/room.test.ts:19`，双方窗与断线宽限见 `tests/room.test.ts:38`，逐席回环见 `tests/room.test.ts:66`，不能替代跨战场求值反序。

分级数量以 `bun scripts/coverage.ts` 对下表的实时统计为准。`bun run coverage` 另列实际执行的直接探针；不要将它们与引用测试相加计算通过率。

## 规则清单

#### [scenarios](../balance/scenarios.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| PACK-001 | 解析训练与补员条件 | 部分 | engine/rules/admission.ts#admitted、engine/rules/muster.ts#reserveMusters | 地域、全科技、任一完整设施组及报价复验 |
| PACK-002 | 运行“渡口断粮”微型剧本 | 部分 | engine/core/kernel.ts#runPhase、engine/rules/domain.ts#attrition | 渡口断粮；三角色证据未全验 |

#### [intent](../contracts/intent.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| INTENT-001 | 校验与预留 | 部分 | engine/core/modules.ts#runModules、engine/core/kernel.ts#accept | 批次预检与单令分流；两点重送见G11 |

#### [kernel](../contracts/kernel.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| KERNEL-001 | 从冻结输入生成一次提交 | 部分 | engine/core/kernel.ts#advance、engine/core/kernel.ts#seal | 候选核账；实跑双场求值反序，周月摘要完全一致 |
| STACK-001 | 统一修正栈 | 有实现 | engine/rules/domain.ts#evaluateModifiers | 同维叠加与跨维精度算子 |

#### [multiplayer](../contracts/multiplayer.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| NET-001 | 收集月令与断线接管 | 有实现 | engine/core/room.ts#Room | 提交揭示、重试回执、双窗断线一次宽限与截止接管 |

#### [persistence](../contracts/persistence.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| SAVE-001 | 只回退未提交的阶段 | 有实现 | simulator/archive.ts#Archive、engine/core/kernel.ts#restore | 候选恢复、存档冻结和写入故障重试；见G19 |

#### [plugin](../contracts/plugin.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| PLUGIN-001 | 检查清单与扩展能力 | 部分 | engine/plugin-host/compiler.ts#compileRuleset | 依赖能力；跨层冲突待核 |
| ERA-001 | 切换规则并保留历史 | 有实现 | engine/plugin-host/era.ts#migrate、simulator/archive.ts#Archive | 缺兵种拒绝、旧帧可读与追查期限连续 |

#### [projection](../contracts/projection.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| VIEW-001 | 从同一事实生成不同视图 | 部分 | engine/core/kernel.ts#project、engine/core/visibility.ts#capture、engine/core/visibility.ts#since | 逐席快照与游标续读；私人主体差分见G33 |

#### [settlement](../contracts/settlement.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| CLOCK-001 | 编排月初、四周与月末 | 部分 | engine/core/kernel.ts#runPhase、engine/core/room.ts#Room | 四周月结与房间双方窗；跨场同席见G30 |

#### [01-world-and-clock](../rules/01-world-and-clock.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| WORLD-001 | 建立统一世界 | 部分 | engine/core/kernel.ts#createWorld | 创世冻结；异地运行待核 |
| TIME-001 | 把战争挂在唯一周历上 | 部分 | engine/core/kernel.ts#runPhase | 周序月结；跨年战争待验 |
| RNG-001 | 按档位选择确定性替代或登记掷点 | 部分 | engine/plugin-host/rolls.ts#observations、engine/core/draw.ts#drawFor | 天气、市场、情报、命途登记；战斗非零档仍拒绝 |

#### [02-role-and-authority](../rules/02-role-and-authority.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| ROLE-001 | 冻结人物、职位与治权 | 部分 | engine/rules/politics.ts#snapshot | 权限快照；继位空窗待核 |
| ROLE-002 | 分配四池并隔离用途 | 部分 | engine/rules/politics.ts#openPools | 季池城信；跨池隔离待验 |
| ROLE-003 | 逐席计算每周操作上限 | 部分 | engine/rules/politics.ts#weeklyLimit | 兼任去重与双战区预算算子；逐席整周待联验 |
| ROLE-004 | 按动作核价并拒绝超额操作 | 部分 | engine/core/modules.ts#runModules | 批次核价；旧单令另走入口 |
| ROLE-005 | 只限制高级计划并发 | 有实现 | engine/rules/politics.ts#manage | 高级计划上限独立于余点；断线兜底另见G10 |
| ROLE-006 | 裁决同一目标的权力冲突 | 部分 | engine/rules/politics.ts#precedence | 权力优先级；三方冲突待验 |
| ROLE-007 | 按已核实贡献记功与纠错 | 部分 | engine/rules/politics.ts#post、engine/rules/court.ts#review | 查实记功、重放去重与修订差额；终局分段见G40 |
| ROLE-008 | 折算评定票权 | 部分 | engine/rules/politics.ts#voteWeight | 票权含负功绩归零；名号组合未全验 |
| ROLE-009 | 区分奉令、请命与抗命 | 部分 | engine/rules/politics.ts#answer | 应答处理；同令再抗命待验 |
| ROLE-010 | 登记内斗与清明度后果 | 部分 | engine/rules/politics.ts#closeClarity | 清明度结算；临界民心待核 |
| ROLE-011 | 受理弹劾与执行裁决 | 部分 | engine/rules/politics.ts#impeach | 两人联署、裁决与下周降职；完整申诉链未验 |
| ROLE-012 | 试算政体对批准与追责的影响 | 部分 | engine/rules/politics.ts#decide | 政体判定；追认冲抵待核 |

#### [03-governance](../rules/03-governance.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| ROUTE-001 | 选择合法路线并确定抵达周 | 部分 | engine/rules/domain.ts#findRoute、engine/rules/war.ts#route | 同成本裁决、国内优先与借道；撤权交接未全验 |
| GOV-001 | 计算政令效能并授权 | 部分 | engine/rules/domain.ts#computeEfficiency | 实任太守、真实关隘与通行切断；全设施天气待验 |
| GOV-002 | 按周采样、月末结算离心 | 部分 | engine/rules/domain.ts#risk、engine/rules/politics.ts#monthlyRisk | 四次采样及赴任减半交接；非全月提交证明 |
| GOV-003 | 赴任与恢复治权 | 部分 | engine/rules/politics.ts#travel | 断路、协定撤权、到任周失效与授权有效对照通过 |

#### [04-economy](../rules/04-economy.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| ECO-001 | 锁定城产与方针 | 部分 | engine/core/kernel.ts#runPhase | 方针与月产联动，双方改令空档见G31 |
| ECO-002 | 试算征兵上限并预留转籍 | 部分 | engine/rules/muster.ts#reserveMusters | 居民与按单报价预留；未绑定单位维持逐人计价 |
| ECO-003 | 核销人口流量 | 部分 | engine/rules/economy.ts#population、engine/rules/economy.ts#closeResidents | 转籍、退役、迁移与在途月结；非全部人口来源 |
| ECO-004 | 按周实收月产 | 有实现 | engine/rules/domain.ts#produce、engine/core/kernel.ts#runPhase | 分周余数与实收；非功绩投影 |
| ECO-005 | 从实粮支付周军需 | 部分 | engine/rules/domain.ts#feed | 毫粮分组；随军库存与运力未核 |
| ECO-006 | 隔离钱包并锁定成交价 | 有实现 | engine/rules/economy.ts#quote | 分钱包锁价、续锁拒绝与释放核销；见G32 |
| ECO-007 | 按未偿本金结息 | 有实现 | engine/rules/economy.ts#accrue、engine/rules/economy.ts#repay | 按本金单利、还款次序与清偿留案 |
| ECO-008 | 更新行市并隔月生效 | 部分 | engine/rules/economy.ts#reprice | 行市夹限、延后生效与双掷点；非完整随机剧本 |
| ECO-009 | 分战区试算供需 | 部分 | engine/rules/economy.ts#demandBand | 分区与跨区实收去重；仅领域账 |
| ECO-010 | 分离虚报和实际侵占 | 部分 | engine/rules/economy.ts#divert | 虚报不改实兵，截留另过账；见G26 |
| ECO-011 | 逐笔冲抵退赃与公审应收 | 部分 | engine/rules/economy.ts#rulings | 追缴裁决；挂欠重放未核 |
| ECO-012 | 核平月度物资账 | 部分 | engine/rules/economy.ts#closeBooks、engine/core/kernel.ts#seal | 城粮差一拒绝与总账核平；非所有账户逐项注错 |
| ECO-013 | 移交地域与毁损设施 | 部分 | engine/rules/economy.ts#heartbeat、engine/rules/economy.ts#canTrain | 继承毁损态不继承科技；未验完整修复链 |
| ECO-014 | 校验工艺链扩散与解锁 | 部分 | engine/rules/economy.ts#advanceTech | 科技图与模仿滞后；船坞编制扣费未联验 |
| ECO-015 | 限制细作剥夺范围 | 部分 | engine/rules/economy.ts#act、engine/rules/economy.ts#advanceTech | 假材料与越界拒绝，85回退、90单点清除 |

#### [05-information](../rules/05-information.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| INF-001 | 按席位裁剪消息 | 部分 | engine/core/kernel.ts#project、engine/core/visibility.ts#capture | 快照和增量按席过滤；换人不继承私人游标 |
| INF-002 | 收敛识人线索与态度 | 有实现 | engine/rules/intel.ts#personView、engine/rules/intel.ts#observe | 线索半宽、态度与四周冷却；见G17 |
| INF-003 | 计算登庸接洽分 | 部分 | engine/rules/intel.ts#contact | 真忠诚参与接洽，视图不露分；非完整登庸 |
| INF-004 | 隔离四层记录并对账 | 部分 | engine/rules/intel.ts#fileReport、engine/rules/intel.ts#receive、engine/rules/intel.ts#freeze | 报页、凭单、查核差额与证据分离；非全链冲正 |
| INF-005 | 建立损失与归因分离的案卷 | 部分 | engine/rules/court.ts#freezeEvidence | 损失主体分离；未触发伏击待核 |
| INF-006 | 受理查证与分档明查 | 部分 | engine/rules/intel.ts#request、engine/rules/intel.ts#inspect | 权限、24周窗、两信65阈值与战时锁 |
| INF-007 | 执行暗查并累计风声 | 有实现 | engine/rules/intel.ts#inspect | 低随机轮读、原件去重与风声60触发移交 |
| INF-008 | 衰减流言并保留矛盾 | 部分 | engine/rules/intel.ts#decay、engine/rules/intel.ts#conflict | 偏置衰减与矛盾并列；长期传播待验 |
| INF-009 | 冻结可指向的归因证据 | 部分 | engine/rules/court.ts#freezeEvidence | 冻结责任；疑似转确证未联验 |
| INF-010 | 公示案件并移交迟到确证 | 部分 | engine/rules/court.ts#review、engine/rules/court.ts#closeCredibility | 首准移交；多月迟授权待核 |
| INF-011 | 分轴结算窃密和暴露 | 部分 | engine/rules/intel.ts#spy、engine/rules/intel.ts#resolve、engine/rules/intel.ts#trace | 取得与暴露分轴、延时痕迹非归因；组合未全验 |
| INF-012 | 布置有限伪卷 | 部分 | engine/rules/intel.ts#decoy、engine/rules/intel.ts#submit | 伪卷限额、重送与失权复验；见G28 |

#### [06-diplomacy](../rules/06-diplomacy.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| DIP-001 | 登记有约束力的条款 | 部分 | engine/rules/treaties.ts#validateTerms | 条款校验；口头承诺待核 |
| DIP-002 | 匹配双方协定令 | 部分 | engine/rules/treaties.ts#match、engine/rules/court.ts#negotiate | 双边匹配；异城援军待核 |
| DIP-003 | 在周界切换通行权 | 部分 | engine/rules/treaties.ts#canPass | 通行资格；撤权在途待核 |
| DIP-004 | 记录违约候选而不公开扣分 | 部分 | engine/rules/treaties.ts#perform | 履约；临期免责待核 |
| DIP-005 | 按持证方和具体目标判宣战理由 | 部分 | engine/rules/treaties.ts#publicCause | 持证方、目标与版本绑定；非全外交组合 |
| DIP-006 | 执行宣战并区分两方责任 | 部分 | engine/rules/treaties.ts#diplomacy | 外交行动；罗织两方处理待核 |
| DIP-007 | 按确证责任事实一次结算信义 | 部分 | engine/rules/court.ts#closeCredibility、engine/rules/treaties.ts#treaties | 同责去重封顶、同战取高与迟准移交 |
| DIP-008 | 按公示证据发动制裁 | 部分 | engine/rules/treaties.ts#sanction | 公开前禁止、分目标疲劳；未全链动员 |
| DIP-009 | 按约定宽限期核验弹性履约 | 部分 | engine/rules/treaties.ts#perform | 按实收凭单去重与一周宽限；未全链运输 |

#### [07-war](../rules/07-war.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| WAR-001 | 冻结战争快照并分离三权 | 部分 | engine/rules/conquest.ts#initControls、engine/core/front.ts#roadsFor | 三权路线；税权待核 |
| WAR-002 | 推进在途部队并判接敌 | 部分 | engine/rules/war.ts#advance | 行军、断路改道与真实速度规避；突破分支未全验 |
| WAR-003 | 核算军粮与通行中断 | 部分 | engine/core/kernel.ts#runPhase、engine/rules/domain.ts#feed | 周粮实扣；毁桥汇总待核 |
| WAR-004 | 接纳增援与阻援战场 | 部分 | engine/rules/war.ts#admit | 援军准入；异场锁待核 |
| WAR-005 | 分派八种攻城法 | 部分 | engine/rules/war.ts#siegeOrder | 八法分派与隧道工期；非各法全程提交 |
| WAR-006 | 补齐包围度中段并推进围城 | 部分 | engine/rules/war.ts#progress | 中段暂停恢复与真实欠付；非全部围城参数 |
| WAR-007 | 裁决突围与唯一攻城胜者 | 部分 | engine/rules/war.ts#resolve、engine/core/kernel.ts#runPhase | 内应优先到单次军管，争夺另测；见G13 |
| WAR-008 | 结算每周缺粮、围困与退场 | 部分 | engine/rules/domain.ts#attrition、engine/core/kernel.ts#runPhase | 先逃后溃；跨阶段补差待核 |
| WAR-009 | 提交战损与军管结果 | 部分 | engine/core/kernel.ts#seal | W5候选随W6发布；见G13，不推及全部战损 |
| WAR-010 | 按月末最终控制清算法理 | 部分 | engine/rules/conquest.ts#settleControls | 同月失守、补给和收复净额已验；复杂争议待核 |
| WAR-011 | 限定局部战役及回写范围 | 部分 | engine/rules/war.ts#campaignOrder | 战区绑定及三种回写过滤；非跨月联验 |

#### [08-battle](../rules/08-battle.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| BTL-001 | 固定战场顺序与回合上限 | 部分 | engine/rules/battle.ts#fightRound、engine/rules/initiative.ts#battleOrder、engine/core/waves.ts#resolveWaves | 双队争先交替与平分、旧档位差分；多队先机未开放 |
| BTL-002 | 校验手动与自动意图 | 部分 | engine/rules/tactics.ts#reserve、engine/rules/tactics.ts#instruction、engine/ai/strategy.ts#resolveTactics | 手动预留、模板与自动指令；同令异费见G21 |
| BTL-003 | 登记有效实战与部队履历 | 部分 | engine/rules/battle.ts#finishEncounter | 战终授记；转隶待核 |
| BTL-004 | 按真实训练与战历判档 | 部分 | engine/rules/formation.ts#gradeOf | 训练战历判档；设施精锐待核 |
| BTL-005 | 计算混编移动预算 | 有实现 | engine/domain/movement.ts#movementBudget | 混编预算与骑弩拖累算子 |
| BTL-006 | 逐格支付最差通行成本 | 有实现 | engine/domain/movement.ts#moveAlong | 逐格成本和禁入算子 |
| BTL-007 | 区分远射与被迫近战 | 部分 | engine/rules/formation.ts#damageWeights | 射程护卫；冲击减免待核 |
| BTL-008 | 解析克制、适性与战法原子 | 部分 | engine/rules/formation.ts#damageWeights、engine/rules/tactics.ts#resolveTechnique | 适性、指挥费与伤害原子；战法未全验 |
| BTL-009 | 更新士气与指挥 | 部分 | engine/rules/tactics.ts#spiritChange、engine/rules/tactics.ts#recoverCommand | 士气分组与指挥恢复算子；未验全场循环 |
| BTL-010 | 按攻守组成计算一次基础伤害 | 部分 | engine/rules/roster.ts#formationDamage | 权重余数；全维修正待核 |
| BTL-011 | 分摊混编损失并分离死伤俘 | 有实现 | engine/rules/roster.ts#transferLoss、engine/rules/pursuit.ts#pursueExit | 普通与追击分池；非主将 |
| BTL-012 | 推进城门与市街两阶段 | 部分 | engine/rules/conquest.ts#siegeRound | 破门非即胜；兵器面板待核 |
| BTL-013 | 终止战斗与处理僵局 | 部分 | engine/rules/battle.ts#fightRound | 回合限制；末轮优先待核 |
| BTL-014 | 处理撤退、溃走与主将被俘 | 部分 | engine/rules/tactics.ts#retreat、engine/rules/pursuit.ts#pursueExit | 撤退追击；押解待核 |
| BTL-015 | 投影战损与归因线索 | 部分 | engine/rules/tactics.ts#projectResults、engine/core/visibility.ts#capture | 战报裁剪与增量流；非完整归因链 |
| BTL-016 | 守恒拆编、补员与归队 | 部分 | engine/rules/registry.ts#reduce、engine/rules/muster.ts#fulfillMuster | 首征拆合保留士气及人次，旧籍另测 |
| BTL-017 | 整周训练或休整 | 部分 | engine/rules/service.ts#train、engine/core/kernel.ts#settleCare | 整周复核；中断未全验 |
| BTL-018 | 救治、赎回与收拢 | 部分 | engine/rules/recovery.ts#finishCare、engine/rules/service.ts#deliverPrisoners | 恢复赎回；多来源待核 |
| BTL-019 | 核销去向与再动员 | 部分 | engine/rules/registry.ts#recallVeterans | 旧籍再征保留批次与战历；非全部去向总账 |

#### [09-character](../rules/09-character.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| LIFE-001 | 建立出身与履历 | 部分 | engine/rules/life.ts#initial | 出身一次、换控不重发遗物；非全部出身配置 |
| LIFE-002 | 按条件权重生成候选牌 | 部分 | engine/rules/life.ts#sampleCards | 无放回候选与挂起不推进牌序；未验完整牌库 |
| LIFE-003 | 结算抉择与默认应答 | 部分 | engine/rules/life.ts#closePaths、engine/rules/court.ts#choosePaths | 季末锁答；固定卡非完整牌库 |
| LIFE-004 | 区分死亡、继位和人物传承 | 部分 | engine/rules/life.ts#settleDeaths | 死亡、继位和遗物受托分离；非多代联验 |
| LIFE-005 | 保留无继承者的参与入口 | 有实现 | engine/rules/life.ts#changeSeats | 观战、候选竞争及续席隔离；见G23 |
| LIFE-006 | 试算继位顺位与空缺竞争 | 部分 | engine/rules/life.ts#rankSuccessors | 同分按支持裁决；空缺竞争未全验 |
| LIFE-007 | 分别结算世界、势力与个人目标 | 部分 | engine/rules/life.ts#goals | 终局、连续归属与死亡封存；见G40 |
| LIFE-008 | 试算人物利益与选择代价 | 部分 | engine/rules/life.ts#weighInterest | 利益权衡；实际抉择待核 |
| LIFE-009 | 试算命途进阶与跨派融合 | 部分 | engine/rules/life.ts#eligible | 名号封顶与跨派融合去重；非全牌库 |
| LIFE-010 | 试算在野募兵、据坞与自立 | 部分 | engine/rules/life.ts#settleHoldings、engine/rules/life.ts#canFound | 申请去重、断控重置与次周换席；见G37 |

#### [10-ai](../rules/10-ai.md)

| 编号 | 规则 | 分类 | 源码或边界 | 已核行为与限制 |
|---|---|---|---|---|
| AI-001 | 按目标席位视图选择合法意图 | 部分 | engine/core/front.ts#observe、engine/ai/decide.ts#decide | 职位裁剪与隐藏置换已验，跨城未授权不授予敌军事实 |
| AI-002 | 为每个缺令单位补免费自卫或维持 | 部分 | engine/ai/strategy.ts#fillBattleOrder | 三队双场断线，零余额补全基本动作；见G10 |
| AI-003 | 在周界保留承诺并分配预算 | 部分 | engine/ai/decide.ts#decide | 逐席预算；代管借点待核 |
| AI-004 | 处理断线认领、计时与回归 | 部分 | engine/ai/strategy.ts#resolveControl、engine/core/room.ts#Room | 反复断线一次宽限、代管与下窗回归 |
| AI-005 | 锁定月度应答并拒绝事后改令 | 部分 | engine/core/room.ts#Room | 月令承诺与揭示核对；不匹配不采纳 |
| AI-006 | 复用唯一战斗解析器 | 有实现 | engine/ai/strategy.ts#resolveTactics、engine/rules/battle.ts#fightBattle | 手自动同攻走同一解析器，费用分源；见G21 |
| AI-007 | 比较势力战略目标 | 部分 | engine/ai/strategy.ts#rankStrategy | 战略排序；真实执行待核 |
| AI-008 | 比较战区行动收益 | 部分 | engine/ai/strategy.ts#rankCampaign | 战区排序拒绝超预备点和借用周额；非全局执行 |
| AI-009 | 比较城市内政优先级 | 部分 | engine/ai/strategy.ts#rankCity | 城市排序、隔绝与信不足过滤；非整月执行 |
| AI-010 | 比较可见战术动作 | 部分 | engine/ai/strategy.ts#rankTactics | 可见选项、非法过滤和行动点不足；非整场执行 |
| AI-011 | 权衡个人意愿与已受命职责 | 部分 | engine/ai/strategy.ts#rankPersonal | 排序不代签；个人意见与实际权限分离 |

## 黄金样例逐项对照

| 编号 | 对照规则 | 范围 | 相关测试 | 已核与未核 |
|---|---|---|---|---|
| G01 | GOV-001 | 算子 | tests/ledgers.test.ts:70 | 满值1000与畅通 |
| G02 | GOV-001 | 算子 | tests/ledgers.test.ts:70 | 五因子745与折损 |
| G03 | GOV-001 | 算子 | tests/ledgers.test.ts:70 | 下限与无路250隔绝自治 |
| G04 | GOV-001 | 算子 | tests/ledgers.test.ts:70 | 仅执行因子变化，六个档位边界 |
| G05 | GOV-003 | 集成 | tests/passage.test.ts:70 | 正式通行协定周3出发，周4途中或周5到期、撤权，ETA空、未到任；有效时只授一次 |
| G06 | GOV-002 | 领域 | tests/politics.test.ts:191 | 风险6/3/1/0增3真空3周；全程赴任亦增3，C3不重交 |
| G07 | ECO-004 | 提交 | tests/supply-closure.test.ts:40 | 锁定103，W2实收25/25/25/28；第四周恢复、C2实物和C6终值一致 |
| G08 | BTL-005、BTL-006 | 算子 | tests/tactics.test.ts:30 | 骑75弩25平原六步，添一兵器遇山禁入 |
| G09 | BTL-004 | 算子 | tests/battle.test.ts:19 | 无设施老老老精四组 |
| G10 | ROLE-005、AI-002 | 集成 | tests/room-boundary.test.ts:170 | 两场三断线单位槽，已有模板一份；新增拒绝、维持0费，两个受控席余额均为0 |
| G11 | INTENT-001 | 集成 | tests/politics.test.ts:209、tests/politics.test.ts:227、tests/season.test.ts:44 | 余1拒绝不扣；余2重送同批只落两笔，恢复一致 |
| G12 | WAR-010 | 提交 | tests/frontline.test.ts:17 | 第2周失城，第3周乙发粮、甲运单挂起，第4周收复；无重复易主或功绩 |
| G13 | WAR-007 | 集成 | tests/war.test.ts:167、tests/season.test.ts:70 | 同城双成功只开内应一次；W5生成一条军管随周提交，C1一次 |
| G14 | WAR-008 | 算子 | tests/domain.test.ts:129 | 传补差零逃4余96；非跨阶段 |
| G15 | INF-005 | 集成 | tests/disclosure.test.ts:44 | 匿名损失30；未给归因的真实主谋与第三者均不能指名，无定向扣分 |
| G16 | DIP-007、INF-010 | 领域 | tests/court.test.ts:98、tests/court.test.ts:113、tests/court.test.ts:130、tests/treaties.test.ts:105 | 重复原件和调查仅结一次；私证免罚，C4首准下月一次 |
| G17 | INF-002 | 领域 | tests/intel.test.ts:42 | 声名50识人半宽15至6，周8访、11拒、12可再访 |
| G18 | INF-007 | 领域 | tests/intel.test.ts:102 | 低随机C/A/B取ABC六轮再AB，三原件、无掷点事件 |
| G19 | SAVE-001 | 集成 | tests/era.test.ts:135、tests/era.test.ts:162 | 第四周插件W5失败保留三周，C6存储失败保留四周，旧视图不变 |
| G20 | KERNEL-001 | 集成 | tests/season.test.ts:135 | 同一冻结输入下反转两场的实际求值次序，逐提交比事件、摘要与全档 |
| G21 | AI-006 | 领域 | tests/strategy.test.ts:166、tests/tactics.test.ts:52 | 同攻解析结果相等损12/9费1/0；内核另比维持兵数与军籍 |
| G22 | ERA-001 | 集成 | tests/era.test.ts:56 | 缺骑兵映射拒绝且旧头未动；合法迁移后旧帧可读、追查23至24周过期 |
| G23 | LIFE-005 | 领域 | tests/life.test.ts:183 | 无继承者观战、接手候选，竞争败者仍有等待入口 |
| G24 | PACK-001 | 集成 | tests/admission.test.ts:81、tests/admission.test.ts:126 | 完好船坞缺科技拒绝；补足后允许实际扣款，易主不继承 |
| G25 | PACK-002 | 提交 | tests/kernel.test.ts:15 | 路线2、4、无、2重开零粮 |
| G26 | ECO-010、ECO-011 | 领域 | tests/economy.test.ts:204 | 10和20退5，城75私25总100，案留侵占30已还5 |
| G27 | ECO-005 | 提交 | tests/frontline.test.ts:60、tests/supply-closure.test.ts:71 | W2实扣一次；z属A、a属B，均需1，a实收1、z欠1，军团汇总不再扣账 |
| G28 | INF-012 | 集成 | tests/disclosure.test.ts:71 | 合法重送仅执行一次，余2，三费批次拒绝；失权后凭单无效、余额同无单对照 |
| G29 | ECO-002 | 集成 | tests/admission.test.ts:126、tests/admission.test.ts:151 | 锁55人10金1信；成功50445与355，另验锁定拒绝和恢复 |
| G30 | CLOCK-001 | 集成 | tests/strategy.test.ts:189、tests/tactics.test.ts:72、tests/wave.test.ts:127 | 余1异方次X先，同方次Y先；双场核验拒单、免费维持、兵数、实扣和反序重放 |
| G31 | ECO-001 | 集成 | tests/season.test.ts:185、tests/policy.test.ts:82 | 换主前后双方方针改令均拒，保留手动，4周各100 |
| G32 | ECO-006 | 领域 | tests/economy.test.ts:79 | 150锁138续锁12，再锁1拒，释放12后核销余12 |
| G33 | VIEW-001 | 集成 | tests/disclosure.test.ts:122、tests/credibility.test.ts:79 | 更换隐主与原件号，旁观功绩、损失、信义及跨月引用不变，迟准扣25一次 |
| G34 | WAR-008 | 提交 | tests/kernel.test.ts:35 | 前两周耗至6逃4溃96无战无接管 |
| G35 | ECO-005、BTL-010 | 提交 | tests/registry-closure.test.ts:138、tests/frontline.test.ts:79、tests/registry-closure.test.ts:188 | 同源10队总需3逃4；显式20队同场普通攻击共池损10。独立指令仍不能绕过锁 |
| G36 | WAR-003 | 提交 | tests/kernel.test.ts:27 | 初粮9第三周付清末周欠付64 |
| G37 | LIFE-010 | 集成 | tests/life.test.ts:256、tests/season.test.ts:161 | 跨周暂控，重送仅扣1点，100人建势力一次，再下周换席；断控不复用 |
| G38 | BTL-003 | 算子 | tests/battle.test.ts:27 | 在列19人次28伤1人次2常规 |
| G39 | BTL-014、BTL-011 | 提交 | tests/linked.test.ts:50、tests/pursuit.test.ts:13 | 溃89死3伤6俘2，另核W5退场无追击 |
| G40 | ROLE-007 | 领域 | tests/life.test.ts:197、tests/politics.test.ts:157 | 已守城45查实后53，待审45重放不增；领域C4至C6非整局提交 |
| G41 | GOV-001 | 提交 | tests/frontline.test.ts:49、tests/supply-closure.test.ts:104 | 四关隘与实任太守、忠诚和清明生成W0执行1080，路径800，结果864，客户端无内部因子 |
| G42 | LIFE-003 | 集成 | tests/room-boundary.test.ts:65、tests/room-boundary.test.ts:120、tests/room-boundary.test.ts:134、tests/room-boundary.test.ts:154 | 真实候选，锁b拒改答，C6故障重放，截止优先、挂起不抽、全档重连 |
| G43 | GOV-002、BTL-017 | 规格 | — | 内存删除C3、参数类型或联合末项均拒，合法Train或Rest通过 |
| G44 | BTL-016、BTL-019 | 提交 | tests/registry-closure.test.ts:45、tests/registry-closure.test.ts:79、tests/registry-closure.test.ts:104 | 首征、拆合后士气32与180人次不变；跨月再征保留原批士气与供给线 |
