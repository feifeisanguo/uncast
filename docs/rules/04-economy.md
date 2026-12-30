# 04 · 经济与城市

[总表](00-overview.md) · [时序](../contracts/settlement.md) · [字典](../balance/units.md) · [v2 原文](../archive/rules-v2.md) §2、§6–7、§9.2、§11.3.1、§12、§14。P1：城产到军粮、人口到兵员、价格到支付、赃款到追缴；P2：ECO-009。贪污报表、证据与细作判定见 [情报](05-information.md)，通商权见 [外交](06-diplomacy.md)。

`FIXED=1000`；`roundDiv(n,d)` 最近整数、半入远离零，`floorDiv` 向下、`ceilDiv` 向上，分母须正。`monthIndex`、`weekIndex` 为从 0 起的连续月、周序，`weekOfMonth` 为 1–4。下列键均含世界标识；原子记账按业务键回放原收据，不按重发次数记账。金、粮、学力分列，`populationPersons`、`troopCount` 均按人。示例中的试算参数不是默认值；未配置的提案关闭，不用零填补待定参数。

## 城市与人口

### ECO-001 【修正】锁定城产与方针
- 阶段：M4；键 `(monthIndex,cityId,planId)`，每城每月仅一份生效计划，替换草案不增产。
- 输入：`planCity(city: City, policy: Policy, orders: Order[], effects: Stack) -> CityPlan`。
- 前置：校验治权、执行周、自治限制与可用 `cityWorkOrder`；只纳入已到效订单。M0 至 M4 权限取最近有效席位快照与当前行政可执行域的交集；失效权限剔除，新主不提前扩权。若换主或军政冲突致无人有权下令，保留仍合法、无新增支出的原方针，否则自动建手动中性计划（原手动亦保留），两方越权单均不收费；新报按当前授权裁剪。农业、商业、`cityMorale`、`citySecurity`、`cityDefense`、文化各 0–100，人口另计。
- 执行：地域基底→建筑→地标，读取毁损态；按治理分册仅对吃政令效能的动作应用一次执行系数，不重折全城存量。月基础粮 `agriculture*8`、金 `commerce*8`，各取对应效果栈最终千分比 `rate`，`roundDiv(base*rate,1000)`；城门基础耐久 `cityDefense*20` 不是每月回血。月内变动下次重编计划；毁粮、断运另记实际损失，不回算已产。
- 输出：`cityPlanned(cityId,monthIndex,grainPlan,goldPlan,policy)`；物资账锁计划不入库，L4 授权报表；内政按令耗任务信，自动运行和任务信内政均耗 周操作 0，不豁免独立周令。
- 异常：`invalidPolicy`、`orderNotEffective` 不支出、不覆盖；地域密令须通过治理门槛，未登记修正不进栈。
- 验收：农 50、商 25、城防 40，仅发展档 → 月粮 480、金 240、基础耐久 800，当前已损耐久不变。换主空档原手动、旧主改发展、新主改输送，两单均拒 → 月粮 400，首周 100。

| 方针（v2 §6，‰ 加项） | 农 | 商 | 征兵 | 城防 |
|---|---:|---:|---:|---:|
| 发展 | +200 | +200 | −100 | 0 |
| 进攻 | 0 | −100 | +300 | −100 |
| 防守 | 0 | 0 | +100 | +300 |
| 输送 | −100 | +100 | 0 | 0 |
| 手动 | 0 | 0 | 0 | 0 |

### ECO-002 【提案】试算征兵上限并预留转籍
- 阶段：M4；键 `(cityId,monthIndex,recruitOrderId)`，按裁决顺序、再按订单 ID 共享月上限。
- 输入：`recruit(populationPersons: Int, cityMorale: Int, troopCount: Int, requestPersons: Int, plan: RecruitPlan) -> MusterReservation`。
- 前置：v2 的 `floor(P*M/50)` 只给 P 千人，未定结果单位、周期和人口是否含现役。试验版以月初非现役人口为基数、结果按人、现役另列；训练/补员须己方科技满足且训练城符合 `UnitDecl` 的地域、设施、等级与完好条件；有权限、任务信及报价对应军费。
- 执行：试算 `baseCap=floorDiv(startPersons*cityMorale,50000)`，不先截千人；`cap=min(startPersons,roundDiv(baseCap*recruitPermille,1000))`，征兵方针与执行效能由统一栈给 `recruitPermille`。整单不得超过 `min(populationPersons-reservedPersons,cap-usedPersons-reservedPersons)`。若目标已锁立即拒绝；否则仅锁本月名额、居民、报价、任务信，`recruitOrderId=rosterOrderId`。M4 不转籍、不实扣，首个 W0 由 BTL-016 复验并消费一次，拒绝全退不自动改投；月内不补开 M4。调动不重招；归队从伤兵池转，不再扣居民。
- 输出：`musterReserved(recruitOrderId,cityId,unitId,persons,lockedGold,lockedOrders)`；物资、权力账同一事务建立预留，L3/L4 分域，0 周操作。
- 异常：`capUnitUnresolved` 禁用未选口径；`siteUnavailable`、`capExceeded` 或钱粮不足整单拒绝，预留释放。严禁把结果再乘 1000。
- 验收：试算居民 50500、民心 60、倍率 1000、原兵 300 → 上限 60；M4 预留 55，居民仍 50500、兵 300，同批再招 6 拒绝；W0 通过才变 50445/355；同科技但船坞毁损不能补水师。

### ECO-003 【提案】核销人口流量
- 阶段：C2；键 `(cityId,monthIndex,populationFlowId)`，每条迁移两端共用一键。
- 输入：`closePopulation(openPersons: Int, posted: PersonEntry[], pending: PersonFlow[]) -> PopulationClose`。
- 前置：选用 ECO-002 口径；流量须有来源和去向，死亡、出生有独立凭单，退役有可扣兵员；增长率、饥荒死亡率和移民率待定，不自动造数。
- 执行：按发生周、凭单 ID 核销未过账流量：出生、迁入、退役加；居民死亡、迁出减；核对期末等于期初加净流量减已征，已过账不再扣。迁徙在途入独立池；阵亡只销对应军籍，俘虏/伤兵只移池。
- 输出：`populationClosed(cityId,populationPersons,flowIds)`；物资账写来源、去向及余额，L4 报表；系统 0 点。
- 异常：`unbalancedFlow`、`negativePersons` 阻止过账，不截成零；换主不重置人口。
- 验收：接 ECO-002，另迁出 20、退役 5、阵亡 2 → 居民 50430、现役 348，迁入方或在途池 +20，合计仅减少 2 人。

## 周产、供给与财务

### ECO-004 【沿用】按周实收月产
- 阶段：W2；键 `(cityId,weekIndex,resourceId)`，全城生产先于任何当周补给。
- 输入：`produce(monthPlan: Int, weekOfMonth: Int, cityId: Id) -> Deposit`。
- 前置：ECO-001 已锁定非负月计划；金粮分别结算，使用城市实体账户而非当周争夺方账户。
- 执行：`q=floorDiv(monthPlan,4)`；前三周各 `q`，第四周 `monthPlan-3*q`；实际入城库后才能消费。月末不再发月产；功绩仅传真实产出凭单，不对倒库、贷款、退赃计产。
- 输出：`cityProduced(cityId,weekIndex,resourceId,amount)`；物资账入库，权力账按角色规则汇算 `politicalMerit`，L4 看报表、L5 可核；0 点。
- 异常：`missingPlan`、`invalidWeek` 停止该批，禁止用未来周产垫付。
- 验收：月粮 103 → 25、25、25、28；第 4 周重放仍累计 103；月金 3 → 0、0、0、3。

### ECO-005 【提案】从实粮支付周军需
- 阶段：W2；键 `(unitId,weekIndex,ration)`，随军队在途、驻防、转战共用，不按战场复制。
- 输入：`feed(groups: RationGroup[], stores: Store[], weekIndex: Int) -> SupplyReceipt[]`。
- 前置：作为 [WAR-003](07-war.md) 的试算领用子步，当周生产完成，W1 位置和合法补给线已确定；在列按实兵计，库存只用已到货可用粮。启用 BTL-018 时另收照护凭单，按原供给号、授权来源、优先级和相同耗率并组；以 (episodeId,serviceBatchId,weekIndex) 去重，同人同周不得兼领在列粮。照护不足不推进恢复，不把伤俘计作有效守军。每千人周耗、运输能力和优先级为试算项，非 v2 常量。
- 执行：按下表冻结供给组，`need=ceilDiv(sum(troopCount)*grainPerThousand,1000)` 仅对每组取整一次。每笔限未锁实粮、可交付量与剩余需求最小值，扣减共享库存及运力；不抽私库，不预支在途粮。`shortfall=need-paid`，零库存不是欠付。
- 输出：`rationSettled(groupId,weekIndex,need,paid,shortfall,sourceIds,unitShares)` 组凭单唯一实扣，单位分录含 unitId、forceId、needMilli、paidMilli、shortfallMilli。WAR-003 仅按冻结军团表汇总分录，禁止按军团重排重扣。授权 L3 看结果，L5 核来源；0 点。
- 异常：`missingSupplyRate` 禁止试算；路断则该来源供给 0，已吃随军粮不回滚；军需不足是结果而非负库存。
- 验收：试算 1001 人、每千人 30，需 31；随军 4、城库原 0 加本周产 25、运力足 → 实付 29、缺 2；断路则实付 4、缺 27，私库不动。100 人同组按 10×10 编队，千人耗 30 → 总需 3；一份粮供各需 1 的 a、z → a 收 1000 毫粮、z 欠 1000，调换军团编号不改变结果。

| Draft 2 · W2 子步 | 规则 |
|---|---|
| 分组 | W0 冻结优先序号（小者先，未区分时均 0）及部队归属，W1 后按同势力、同受领节点、相同有序合法来源与配送条件、同优先序号、同正耗率分组。不可用部队或军团 ID 人工划组。来源按路径成本、城 ID 排。组内随军口粮仅限可合法共享者；不得共享的库视作不同来源 |
| 领用 | 首建时 `rationLineId=unitId`，同源拆分继承原号；异源合编保留各军籍原号，按来源分别领用。各组按优先序号、最小 rationLineId、groupId 升序（groupId 为完整分组键的规范编码），组内按 rationLineId 升序。先领可共享随军粮再依次领已到货合法城粮。库存只记整粮；原号分录按人×耗率得毫粮，依次发 `min(剩余毫粮,needMilli)`；同号内按人数最大余数、同余按 unitId 升序分发。余量不足 1 粮作分餐损耗，单列 `wasteMilli`。`paid*1000=ΣpaidMilli+wasteMilli`。各原号分录汇成每单位唯一收据；同组同号的纯拆分不得重置供给顺位 |
| 缺粮 | 按原号 `shortfallMilli>0` 判该供给线所有同组分队欠付，子分录取整不单独判罚。合编队任一原号欠付则该队受一次士气影响，围困逃兵只计欠付原号在列兵员。城内仍驻防的任一队欠付则记本城断粮；无驻军不因空库自动成立。前线或运输队不向来源城传递饥饿标志。库存耗尽只作下周预警，线路封锁单列。重放返回首份组凭单，拒绝同周同单位二次入组 |

### ECO-006 【修正】隔离钱包并锁定成交价
- 阶段：M4；键 `(orderId,chargeId)`；此处锁价预留，执行凭单只核销一次。
- 输入：`quote(order: Order, wallet: Wallet, marketIndexPermille: Int, reserved: Int) -> Quote`。
- 前置：校验用途、所有人、权限、未锁余额与当月有效指数；城金 `cityGold` 与私金 `privateGold` 独立，私库可付赏赐、匿名细作、荐举打点，不得支付或担保军粮。合同转账须双方账户明确。
- 执行：伤兵归队、出征、修城的总基价按 `roundDiv(baseGold*marketIndexPermille,1000)` 一次换算；未声明随行市的固定款项按原数。锁定付款方、收款方或消耗科目与数量；实际履行借贷同额，未执行部分按原单释放，运输另列在途，不凭空到账。
- 输出：`paymentReserved(chargeId,walletId,amount,indexUsed)`；物资账记占用，授权财务或本人可见，匿名不向目标披露；随原动作计费，报价 0 点。
- 异常：`privateSupplyForbidden`、`insufficientAvailable`、`missingPrice` 无预留；变更订单重新校验，不按新指数重扣旧单。
- 验收：出征基价 125、指数 1100、城金 150 → 锁 138，可用 12；第二单需 13 拒绝；取消首单后可用 150。

### ECO-007 【修正】按未偿本金结息
- 阶段：C2；键 `(loanId,monthIndex)`，还款另按 `paymentId` 去重。
- 输入：`settleLoan(principalGold: Int, accruedGold: Int, repayments: Payment[], terms: Terms) -> Debt`。
- 前置：借据、放款对手账、约定计息截点与偿付顺序已登记；不得用借款规避钱包用途。首尾不足月折算、逾期处置待定。
- 执行：按合同截点确认整月计息本金；新增利息 `roundDiv(principalGold*20,1000)`，旧息不转本金。实付按合同冲息/本金并转至钱庄；还款不销案，案底留 12 月，与 24 周追查窗分开。
- 输出：`loanSettled(loanId,interestGold,paidGold,outstandingGold)`；物资账记债权债务与实付，信息账保留案底，双方及授权审计可见；系统 0 点。
- 异常：`missingLoanTerms` 不猜截点；无钱不伪造已还，未付仍挂债。
- 验收：本金 1000 整两月未还 → 每月 20、总欠 1040；如期全还后欠 0，案底仍在。

### ECO-008 【修正】更新行市并隔月生效
- 阶段：C2；键 `(marketId,monthIndex)`，用当月已结交易快照，下月启用。
- 输入：`reprice(marketIndexPermille: Int, demandBand: Int, randomProfile: Mode, rolls: RollContext) -> MarketQuote`。
- 前置：基准 1000，指数 700–1400；需求档在 −150 至 +150 内，分档阈值及基础市场覆盖域待系数表指定，未给不得假造。仅完全随机档允许登记的两颗六面骰。独立【提案】单一市场试算：本月核实军粮需求为实付加缺口，供给为周产合计，需大于供、相等、小于供分别取 +150、0、−150；例如实付 80、缺 30、产 100 → +150。启用 ECO-009 时整体替代此分档，不叠加。
- 执行：零/低随机扰动 `noise=0`，不调用随机；完全随机 `noise=(die1+die2-7)*20`。`next=clamp(marketIndexPermille+roundDiv((1000-marketIndexPermille)*100,1000)+demandBand+noise,700,1400)`；不进同维修正封顶。
- 输出：`marketQuoted(marketId,monthIndex,next)`；物资账写下期价，交易方可见报价，不公开私账需求明细；0 点。
- 异常：`missingDemandBand` 阻止报价；未登记掷点走内核回滚，不偷换成零扰动。
- 验收：低随机 1105、+150 → 1105−11+150=1244，调用 0 次；完全随机同输入骰 6、6 → 1344；1400、+150、零扰动 → 1400。

### ECO-009 【提案】分战区试算供需
- 阶段：C2；键 `(theaterId,monthIndex,marketTrial)`，在 ECO-008 前生成输入，不再另算一次指数。
- 输入：`zoneDemand(theaterId: Id, deliveries: Receipt[], consumption: Receipt[], zoneMap: ZoneMap) -> DemandBand`。
- 前置：显式启用战区市场；月初固定每城唯一战区，分区首期继承原指数；按货单去重，排除撤单、区内倒库、未到货与伪报。
- 执行：试算仅按粮：`supply=真实周产合计+跨区实收`，`demand=实耗+已核军粮缺口+跨区实发`；差额 `gap=demand-supply`。`gap=0` 给 0，否则 `abs(gap)*10>=max(1,supply)` 给同号 150，其余给同号 50。交易按履行城市所属区锁价，禁运只影响实际流量，不额外加价。
- 输出：`zoneDemandReady(marketId,supply,demand,demandBand)`；物资账内部汇总，外部只见 ECO-008 报价；0 点。
- 异常：`ambiguousZone` 拒绝试验配置；未启用仍用原市场，不并收两价。
- 验收：低随机两区起价 1000，各供 100，甲需 110、乙需 99 → 1150、950；甲另有未达运输 20 不变；若当月实收该 20 且需求不变，甲供 120 → 950。

## 贪墨、退赃与对账

### ECO-010 【修正】分离虚报和实际侵占
- 阶段：C2；键 `(sourceVoucherId,diversionId)`，同一原凭单累计不得超可支配额。
- 输入：`postDiversion(voucher: Voucher, claim: Claim, actual: Fact, authorizedPayment: Payment) -> DiversionReceipt`。
- 前置：报表在随后 C4 按 INF-004 留版本；实付须有有效权限、经手范围、真实来源与可划转账户。下表的伪报不是增发凭证。
- 执行：按原凭单核实已发、应发及尚可划转差额；只转移实际截留/冒领部分，原账减与去向账增同额同物，已过账部分只挂索引。伪报本身不增加兵、减伤亡或改变战斗素质；涉案净额由真实流水而非虚报倍数确定。
- 输出：`diversionPosted(sourceVoucherId,assetId,amount,traceId)`；物资账记实、信息账留密封查证引用，仅获授权查得后按证据投影；随原动作，清算 0 点。
- 异常：`unfundedDiversion` 禁止负库或凭报告生钱；只有假报无实付时仍保留假报线索，不生成赃款。
- 验收：实收商税 200 已入城，实际截留 20% → 城库净增 160、赃款账户 +40；再报兵 140、实兵 100 但无冒领实付 → 兵仍 100，赃款仍 40。

| v2 §7 路径 | 污染报表与边界 |
|---|---|
| 虚报兵员 | 报数 `roundDiv(troopCount*rate,1000)`，`rate` 1100–1400 |
| 虚报战损 | 低报 300–700‰，按真实损失乘剩余比例；不能覆盖已封账伤亡 |
| 冒领粮饷 | 以实发与领取凭单对账；不得把私人粮转成军需来源 |
| 截留商税 | 实税乘 100–400‰，`roundDiv`；不得既少计产又重扣城库 |
| 以次充好 | 报精锐实新兵；v2 §7 的 400–600‰ 与 §9.1.1 新兵 800‰ 冲突，额外惩罚【待定】，只按战斗册真实档，不叠乘 |

### ECO-011 【提案】逐笔冲抵退赃与公审应收
- 阶段：C2；键 `(caseId,assetId,receiptId)`；只消费已生效退赃单或上期及更早 C4 的公审裁定。
- 输入：`recover(caseId: Id, illicit: Int, receipts: Receipt[], ruling: Ruling, related: Bool) -> Recovery`。
- 前置：同一赃款凭单并案一次，按物种分账；私下退赃 50% 计入、公审合并额度罚 2–3 倍、关联禁私分沿用 v2；50% 的基数、抵扣顺序、罚金归属细则以下为试算。
- 执行：试算退赃目标 `roundDiv(illicit*500,1000)`，分笔累计至目标，不是每次减半；每实退 1 原库实收 1。公审按合并去重原额和裁定倍率算总应收 `roundDiv(illicit*finePermille,1000)`，仅一次，扣除同源累计实退与已缴；先补足原库损失，余入公库，关联方私库分润恒 0，试算非关联也不分。余额不足只收可付数、余挂应收；不销案。
- 输出：`recoveryPosted(caseId,assetId,paid,returnedToSource,fineToTreasury,due)`；物资账实转，信息账挂收据；私退限当事人与授权审计，公审按通报；系统 0 点。
- 异常：`duplicateClaim`、`invalidFineRate` 拒绝重复索赔或越界倍数；不同物种无兑换依据不合价，C4 不回写同月 C2。
- 验收：原赃 100、实退 50 后案在；关联公审 2000‰ → 余应收 150；只可付 80 → 再补原库 50、公库罚收 30、挂欠 70、发起人 0；重放不变。

### ECO-012 【修正】核平月度物资账
- 阶段：C2；键 `(monthIndex,accountId,assetId,close)`，在本阶段各实付之后。
- 输入：`reconcile(open: Int, entries: Entry[], reserved: Int, actualClose: Int) -> BalanceCheck`。
- 前置：含城库、私库、钱庄、在途、随军、罚没等明细；逐笔有产出、消耗、转移或损失来源，借款负债和应收不作库存。
- 执行：按凭单 ID 去重；`expected=open+produced+received-consumed-sent-lost`，逐库核对实存、`available=actualClose-reserved`；跨库转出入成对，全域抵消。C1 换主只改控制权。未结预留不算消耗；报表与查实更正不得二次记现金。
- 输出：`balanceChecked(monthIndex,accountId,assetId,actualClose,available)`；物资账封存核对底稿，信息账取 L5 审计引用；0 点。
- 异常：`unbalancedLedger`、`negativeAvailable` 中止提交并定位凭单，禁止用补差交易抹平。
- 验收：粮初 10、周产共 103、实吃 80、运出 12、损失 3、锁 5 → 期末 18、可用 13，在途 +12；若实存 17 则拒绝。

## 地域与科技

### ECO-013 【沿用】移交地域与毁损设施
- 阶段：C1；键 `(cityId,ownershipDecisionId)`。
- 输入：`inheritSite(city: City, legalOwnerId: Id, region: RegionProtoDecl, damage: Damage[]) -> Site`。
- 前置：战争分册 `ControlSettled` 已裁定法理归属，军事控制 `militaryControlId` 与行政权 `administrationId` 分列；仅使用创世或纪元锁定的原型 `id,resourceMods,buildSlots,battleMods,specialOrders` 及兵种声明。
- 执行：沿用地域禀赋、建筑槽、地标、设施实际毁损与库存；不复制前主势力科技，攻城残卷另走扩散。训练资格按 ECO-002 的双门槛重验，现有成军可调动。永久改图由地图域在发生周升 `mapVersion`、重算全部补给线并写周提交，不等移交。
- 输出：`siteInherited(cityId,legalOwnerId,facilityStates,stockRefs)`；物资账换控制引用，L0 归属、L4 设施；0 点。
- 异常：`unknownRegion` 拒绝缺原型的包；换包走纪元封存，不重置风声、暗抽或案件。
- 验收：有火攻船科技夺得滨海毁损船坞 → 不可补员；修复且等级满足后可补，不继承敌方科技。

### ECO-014 【修正】校验工艺链扩散与解锁
- 阶段：W5；键 `(factionId,nodeId,progressSourceId)`，先处理 ECO-015 的中断与剥夺，再判解锁。
- 输入：`advanceTech(chain: TechDag, progress: Study[], source: Diffusion, weekIndex: Int, minLagWeeks: Int) -> TechProgress`。
- 前置：势力国策工艺链 3–5 节点、学力 100–300，学力按链或按节点及产生速率待包明定。扩散滞后 3–6 月即 12–24 周，锁定来源周；不限制原研。只认核验为真的材料。
- 执行：拓扑序、同层 `nodeId` 排序；仿效 ×700‰（商路或同盟改用 600‰）、延揽工匠 ×500‰、商贸见闻每季 +50（同季同权益一次）、细作窃密、攻城缴获残卷共五路。倍率作用基数待定，试算按所需学力 `roundDiv(baseCost*rate,1000)`，不叠乘。进度足、前置齐且 `weekIndex>=sourceWeekIndex+minLagWeeks` 才可由扩散解锁；剥夺期间受限。
- 输出：`techAdvanced(factionId,nodeId,progress,unlocked)`；物资账持工艺进度与资格，信息账持图纸来源；本方授权可见，系统 0 点，研究原令另计。
- 异常：`invalidTechDag`、`missingStudyBasis` 禁用相应配置；伪卷不授真实资格，未到期留进度不解锁。
- 验收：试算基费 200、盟友仿效需 120；来源周 10、滞后 12、学力 120、前置齐 → 周 21 未解锁、周 22 解锁；仍须有合规训练城。

### ECO-015 【修正】限制细作剥夺范围
- 阶段：W5；键 `(operationId,victimId,nodeId)`，在 INF-011 实际获取结果后。
- 输入：`disruptTech(operation: SpyResult, espionageAcquisition: Int, progress: Int, rollbackPermille: Int) -> Disruption`。
- 前置：有效剥夺任务，目标与实际取得的真实对应节点相交；不得凭伪卷或无关节点越级抹树。回退率 400–700‰、重研倍率 600–800‰ 的具体选择须已固化。
- 执行：获取度 ≥90 清对应进度与势力解锁；65–89 回退 `roundDiv(progress*rollbackPermille,1000)` 并重验资格；40–64 仅中断本季；<40 无效。重研用 `roundDiv(baseCost*restudyPermille,1000)`，不连乘刷折扣；不毁设施、不抹已成军履历。获取不等于暴露或外交归因。
- 输出：`techDisrupted(operationId,nodeId,lostProgress,pausedUntil)`；物资账记实际损失，信息账接损失引用，受害方只看本方影响与获准证据；随密令，0 追加点。
- 异常：`asymmetricTarget` 拒绝超范围剥夺，缺系数不推算中值。
- 验收：获取度 85 可得完整链但不能完整抹除；进度 150、回退率 400‰ → 余 90；获取度 90 且对应节点真实 → 余 0，设施仍在。
