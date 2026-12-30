# 02 · 角色与权限

[总表](00-overview.md) · [史料 §3、§12、§14](../archive/rules-v2.md) · [人物](09-character.md) · [AI](10-ai.md)

玩家控制人物，不拥有势力的全部操作权。先看「我能管什么」，再看「花谁的哪份额度」。本册规定授权与计价；具体命令在所属阶段调用同一校验，不为月令、周令和战斗各发一份预算。`weekIndex` 为世界周序；`FIXED=1000`，`roundDiv` 半入远离零，向下、向上分别写 `floorDiv`、`ceilDiv`。附表跟随所属规则；【提案】只随显式试验配置启用。P0-08 的硬约束见 ROLE-003~005、AI-001~003。局部【提案】：ROLE-002 将结转计入 7 点封顶、ROLE-005 降限时按计划编号保留、ROLE-007 按原始事实分别截尾、ROLE-008 负票归零与平票维持均为试算选型；未选定时阻止涉及该分支的配置发布，不影响免费兜底。

### ROLE-001 【修正】冻结人物、职位与治权
- 阶段：W0；去重键 `(weekIndex, seatId)`。
- 输入：`freezeAuthority(seatId: Id, weekIndex: Int, appointments: Appointment[], cities: City[], grants: Grant[]) -> AuthoritySnapshot`。
- 前置：席位绑定一个人物；使用已生效任免、到任、罢免与治所记录。M0 至 M4 月令逐项取最近有效权限快照（首月用创世快照）∩ 当前行政有效范围；C1 换主、继位可立即缩权，不向新主、新任或继任者提前授予，仅下个 W0 重冻后可用新增权限。
- 执行：按附表确定每职范围，兼任保留各职授权，逐令用同一授权完整验证 `scope`、`quota`、`approval`，不拼接两职绕过审批。仅操作上限取最高席。势力主最多亲掌一城；其余城有到任太守则由太守执行，否则遥领，传达与自治见治理册。周内变更下个周界生效，死亡等失去行动资格不因旧快照获准下令。
- 输出：权力账写 `authorityFrozen(seatId, weekIndex, characterId, roles, scope, quota, approval)`；本人见权限与缺项，旁人只见获准的任职信息；零成本。
- 异常：第二处亲掌拒绝 `capitalConflict`；越域、额度不足、缺批准分别返回 `outOfScope`、`quotaShort`、`approvalMissing`，不占池。赴任中不占太守席；挂起不借机换人。
- 验收：君主治甲、乙有太守、丙太守尚在途 → 甲亲掌、乙太守、丙遥领；丙到任周界改由太守执行，不给君主追加操作。C1 甲城 X 归乙，旧快照仅甲有权 → 次月 M4 甲、乙改令均拒、零扣；无其他修正、农 50、原手动无新增令时保留手动，计划粮 400、首 W2 入 100；首 W0 才重冻乙权限，已到任且仍有权者再下个 M4 可改。继位空档同样不扩权。

**附表 A · §3.1–3.2，自上而下取最高席。** 范围是授权边界，不代替具体动作的批准、条约与信息校验。

| 席位 | 范围与例外 | 基础/上限 | 主能力、除数、能力上限 | 设施/局势上限 | `governmentClarity < 40` 时扣点 | 高级计划最大数 |
|---|---|---:|---|---:|---:|---:|
| 势力主（含自立者） | 势力战略、治所、遥领；不代扣太守个人预算 | 6/9 | 政治，40，2 | 2/2 | 1 | 5 |
| 都督 | 所辖战区与受命部队 | 5/7 | 统率，40，2 | 1/1 | 1 | 4 |
| 单城太守 | 本城内政与获授权的城防 | 3/5 | 政治，40，2 | 2/1 | 1 | 3 |
| 重臣/幕僚 | 受命议题、卷宗与战区 | 3/5 | 智力，40，2 | 1/1 | 1 | 3 |
| 一般/部将 | 本队与受命事务 | 2/3 | 统率、智力取高，50，1 | 0/1 | 0 | 2 |
| 在野 | 本人、私兵、坞堡；无所在城公权 | 2/4 | 智力、武力取高，50，2 | 2/1 | 0 | 2 |

### ROLE-002 【修正】分配四池并隔离用途
- 阶段：M0；仅季初，去重键 `(seasonId, factionId, poolId, ownerId)`。
- 输入：`openPools(factionId: Id, politics: Int, adviserBonus: Int, institutionBonus: Int, carry: Int, cities: CityAbility[], reserveGrant: Int) -> SeasonPools`。
- 前置：取季初快照；军师加成 0~1、制度加成 0~2，城市 `executionAbility` 为 0~100 整数，不用政令效能千分值。战术配额由已锁定配置给出。
- 执行：按附表开前三池，第四池仅在 ROLE-003 发放。季额度含上季未用结转后仍封顶 7；不把旧预留当可结转余额。城池任务信、战术预备点按季重置，换人不刷新。四池不能互兑；同一命令明列多种费用时须全部满足。
- 输出：权力账写 `poolsOpened(factionId, seasonId, factionQuota, cityWorkOrder, tacticalReserve)`，按授权展示余额、已预留数和归属；不写物资、不扣周操作。
- 异常：`reserveGrant` 非 2 或 3、缺执行能力或加成越界 → `invalidPoolInput`，不推测档位、不部分发放；在野不借用驻地公池。
- 验收：政治 60、军师 1、制度 0、上季余 2 → `min(7,4+2+1+0+1)=7`；三城能力 39/40/100 → 各 1/2/3 信；战术配额 2 不受三城数量影响。

**附表 B · §3、§14，余额按归属键而非操作者归集。**

| 字段 | 归属、刷新 | 数量与职责 | 不提供 |
|---|---|---|---|
| `factionQuota` | 势力/季 | `min(7,4+floorDiv(politics,30)+adviserBonus+institutionBonus+min(1,carry))`，4~7；国策、战略月令、暗查等 | 个人指挥权 |
| `cityWorkOrder` | 势力下按城分账/季 | `min(3,1+floorDiv(executionAbility,40))`，1~3；本城内政、明查 | 跨城调信、战术改向 |
| `tacticalReserve` | 势力/季 | 2~3；仅付标明需要预备点的周级战术改向 | 推翻公开目标、购买周操作 |
| `weeklyActionLimit` / `weeklyActionsLeft` | 每席/周 | 上限与可用余额；控制人工操作及高级计划管理 | 物资、批准或其他席位的点数 |

### ROLE-003 【修正】逐席计算每周操作上限
- 阶段：W0；去重键 `(weekIndex, seatId)`，在 ROLE-001 后。
- 输入：`openWeek(seatId: Id, weekIndex: Int, authority: AuthoritySnapshot, ability: Int, facilities: Facility[], situation: Situation, governmentClarity: Int) -> WeeklyBudget`。
- 前置：使用该席最高职位对应的主能力、有效设施与局势快照，限额不掷骰。`base`、`cap`、`divisor` 及分项上限取附表 A。
- 执行：`skillBonus=min(skillCap,floorDiv(ability,divisor))`；设施同组取最高、异组相加，局势同一条件只计一次。`weeklyActionLimit=clamp(base+skillBonus+min(facilityCap,facilityBonus)+min(situationCap,situationBonus)-clarityPenalty,base,cap)`；首次开周令 `weeklyActionsLeft=weeklyActionLimit`。每月首 W0 在冻结权限和开池后，先按 ROLE-004 处理 M4 挂起申请，再用余量受理普通周令。不按玩家、势力、职位数、城数或战场数合并或复制。
- 输出：权力账写 `weekBudgetOpened(seatId, weekIndex, weeklyActionLimit, weeklyActionsLeft)`；本人及获准代理见本席整数限额和余额，不返回隐藏能力原值；零成本。
- 异常：重复开周、断线重连、换代理或切换手动/自动均读已有余额，不重发；无有效席位报 `seatUnavailable`，不借同势力额度。
- 验收：同势力君主政治 80、有幕府、两战区交战、清明度 39 → `clamp(6+2+1+2-1,6,9)=9`；兼重臣的太守政治 40、无设施无战事 → `3+1-1=3`。前者用 2 后分别余 7、3，重连仍为 7、3。

**附表 C · §3.2，斜线内同组，每组 +1。**

| 席位 | 设施组 | 局势加成 |
|---|---|---|
| 势力主 | 幕府；太学/邸报馆 | 本势力交战战区 1 个 +1，至少 2 个共 +2；遥领不另加 |
| 都督 | 军府/烽燧 | 本战区交战 +1 |
| 太守 | 府学/市署；坞堡 | 本城被围或接壤交战 +1 |
| 重臣 | 幕府 | 受命战区交战 +1 |
| 一般 | 无 | 所在战场交战 +1 |
| 在野 | 坞堡；私兵营/商路 | 所在城战乱 +1 |

### ROLE-004 【修正】按动作核价并拒绝超额操作
- 阶段：W0；周令受理键 `(seatId, weekIndex, intentId)`。附表 D 为共享纯计价表。M4 挂起与首 W0 执行沿用同一意图键及原收据，不重提；W4 按 `(weekIndex, sideWave)` 跨场收齐后受理。
- 输入：`quoteOrder(authority: AuthoritySnapshot, order: Intent, balances: Balances, reservations: Reservation[]) -> Quote`。
- 前置：命令属于当前决策窗；校验本人或代理授权、范围、目标、条约与审批；按 INTENT-001 识别重复提交。带周费的月密令只可在 M4 锁定合法申请及原批次，不执行、不预支首周或借用上月余点；评定提案、弹劾不走此入口。
- 执行：展开批次，逐叶核算四池费用，按归属键求和，对比扣除既有预留后的可用余额。全部合法才由受理事务原子预留，生效转实扣不再减第二次，撤销按意图契约释放。首 W0 对挂起申请按 INTENT-001 顺序复验新权限、目标、治理、审批与全部费用，先预留再生效；失败整单释放，零扣且不顺延。W4 依下表后的方次规则预留。周令不得推翻月令公开承诺；被动遭遇规避例外，不免除自身费用。
- 输出：权力账持有 `orderReserved(intentId, seatId, costs, weeklyActionsLeft)`；席位见逐项费用和缺口。M4 挂起收据不写周余额或实扣；主动评定提案、弹劾只在 W0 合法发起时扣 1 并出具绑定议题或案件的一次性凭单，后续只核原凭单。涉及金粮时由物资账同事务处理；核价本身免费。
- 异常：`weeklyLimitExceeded`、`quotaShort`、`objectiveConflict` 均整单拒绝，无预留、不排队、不顺延。无可用操作的必答位改走 AI-002，不能把被拒的付费命令降价重发。
- 验收：余 1 点，批内两队手动令总价 2 → 拒绝且仍余 1；季额度 0、周余 1 时宣抚失败两池不变；季额度 1、周余 1 且批准齐全 → 宣抚后两池均 0，任务信和预备点不变。M4 密令挂起、首 W0 上限 3 → 成功扣 1，随后 3 费批次整拒、余 2；原申请重送不重扣，首 W0 失权则不执行、不扣。

**附表 D · §3.2，费用按动作而非界面点击次数。**

| 动作 | 周操作 | 并列成本与例外 |
|---|---:|---|
| 普通周令、手动 `BattleIntent` | 1/令；战斗 1/队/回合 | 标记战术改向的另验 `tacticalReserve`；不因多战场刷新 |
| 寻访、荐举、登庸接洽、密令 | 各 1 | 仍验频率、传达、物资与身份；月密令首 W0 复验通过才付 |
| 明查、暗查、巡查点检 | 各 1 | 明查另付本城 1/2/3 信；暗查另付 1 季额度；战中点检未解锁不能买通 |
| 奉令、请命、抗命、弹劾、评定提案 | 各 1 | 弹劾、评定提案仅 W0 付费发起；自动转评定、计票、裁决与结果记录不二次计费 |
| 赏赐、安抚、宣抚 | 各 1 | 赏赐安抚另验金；宣抚另付 1 季额度，已坐大还须评定 |
| 高级计划创建、修改、停用 | 各 1 | 并发另验 ROLE-005；托管不得免费改模板 |
| 自动逐队执行、五档城市方针自动运转、免费维持/自卫 | 0 | 免周操作不免战斗合法性、正常补给与损耗 |
| `BatchIntent` 外壳、月令提交外壳 | 0 | 内部动作照计；战略月令按声明扣季额度，不以外壳重复收费 |
| 信内普通内政、季末个人抉择 | 0 | 前者扣本城任务信；后者不扣四池；明查按专行 |

**附表 D · W4 跨场共用周余额。** `sideWave` 是各场按自身先后手排出的方次，不是阵营或场号。只收本方次已开放的方窗；单窗先锁不先占点，全部收齐（含超时兜底）后依 INTENT-001 统一排序、逐单原子预留，再分场按战斗顺序执行。该方次结束才开放下一方次，只能用余量，不预读后手视图。未获点的必答位走 AI-002。

**跨场验收：** 同席余 1、同级合法手动令各 1 点，甲场 `sequence=2` 先手、乙场 `sequence=1` 后手 → 甲手动；改为两场均先手 → 乙手动。无自卫条件时均为 1 实扣、1 免费维持；调换锁窗或求值完成顺序、重送收据，战场事件及周摘要不变。

### ROLE-005 【修正】只限制高级计划并发
- 阶段：W0；去重键 `(seatId, weekIndex, planId, intentId)`。
- 输入：`admitPlan(budget: WeeklyBudget, activePlans: Plan[], change: PlanChange) -> PlanDecision`。
- 前置：本席有相应战术权限。高级计划指需创建、编辑并持续启用的战术模板实例；模板库条目、基本方针、接管关系、普通自动与核心兜底都不是实例。
- 执行：以 `ceilDiv(weeklyActionLimit,2)` 为本席并发上限，按变更后的启用实例数校验；同席跨战场、真人与代理共计，按上限而非剩余点计算。新周上限降低时已启用项按 `planId` 升序保留至上限，其余本周不运行、不删除、不收管理费。未覆盖单位走 AI-002。
- 输出：权力账写 `planAdmission(seatId, planId, active, reason)`，本席见「高级计划 已用/上限」与未覆盖原因；成功人工管理按附表 D，系统限流免费。
- 异常：超额启用报 `planLimitExceeded`，不占点；计划不存在、失效、停用或全满均不拒绝基本自动，不强迫交权、不限制全服战场数。
- 验收：上限 3、余额 1、已有 2 项 → 第 3 项被拒，余额仍 1；余额变 0 后原 2 项可继续，另 8 队均可免费维持或自卫，不增实例。

### ROLE-006 【修正】裁决同一目标的权力冲突
- 阶段：M4；去重键 `(monthId, targetId, conflictId)`。
- 输入：`resolveAuthority(orders: RevealedOrder[], snapshot: AuthoritySnapshot, precedence: Rank[]) -> Ruling`。
- 前置：先按 ROLE-001 的月令交集验权，仅比较已合法揭示、针对同一事项、互不相容的命令；硬性合法性高于偏好。各层只比较同一层的对象。
- 执行：按附表 E 权力行逐级筛选，兼容命令不互斥；同级比较已冻结资历功绩顺位，仍同序按意图契约的 `(seatId, sequence, intentId)` 升序。只将胜出令交所属规则执行，失败令释放预留。
- 输出：权力账写 `authorityRuled(conflictId, winnerId, basis, rejectedIds)`；当事人见自身结果与可见裁决依据，密令内容不随裁决公开；裁决免费。
- 异常：缺必需批准的诏令不进入比较；无合法候选报 `noValidOrder`，维持原状态，不使已拒命令复活。
- 验收：合法评定与相反特许状并存 → 评定胜；若另有合法诏令 → 仅诏令生效；无效诏令不压倒评定。

**附表 E · §12，左侧优先。**

| 层 | 顺序与边界 |
|---|---|
| 规则 | 核心结算顺序 > 插件修正 > 剧本覆盖 |
| 权力 | 君主诏令 > 评定决议 > 职位范围 > 特许状 > 资历功绩 |
| 信息 | 权威真实层 > 确证证据 > 交叉情报 > 单一来源线索 > 污染视图；不向 AI 或客户端开放真实层 |
| 托管 | 战场方针 > 战术模板 > 国策契约 > 既有条约 > 近期评定决议 > 通用启发式；有效条约的硬约束先验，详 AI-001 |
| 公平 | 多人公平红线 > 个人线收益 > 叙事演出 |

**附表 F · §12，单写者。**

| 账本 | 持有 | 禁止 |
|---|---|---|
| 物资 | 金粮兵械、城库私库、行市、城市实际状态 | 将个人线奖励直接兑成物资 |
| 权力 | 职位、四池、`politicalMerit`、`voteWeight`、`governmentClarity` | 以有额度代替有权限 |
| 信息 | 真实情报、线索、证据、信义、偏置、离心征兆 | 把真实隐藏值附在席位回执 |
| 关系 | 羁绊、`loyalty` 与态度、愿望、`fame`、家族声名、名号、命途标记、离心度 | 越账改物资上限或票数 |

### ROLE-007 【修正】按已核实贡献记功与纠错
- 阶段：C4 的 3b2；读 3b 核实结论，先记功再由 3c 准备投影。去重键 `(sourceEventId, characterId, meritKind, revisionId)`。
- 输入：`postMerit(characterId: Id, facts: CreditedFact[], previous: MeritEntry[]) -> MeritDelta`。
- 前置：取已确认归属与受益人、可归责的战报、内政实绩和案件结论，不取自报总数。按原始事实归集，分配给多人时不得重复计算同一份数量。
- 执行：按附表 G 算该事实最新应得值，减去同事实同人同类已记净额，只入差额；推翻旧归因先冲旧人再记新人。城池以 C1 确认结果为准，周内反复易手不刷分。公开来源可提异议，查实后随新版结论冲正。
- 输出：权力账内部写 `meritPosted(sourceEventId, characterId, meritKind, delta, politicalMerit)`；公开可核验的类别、增减与独立别名 `publicFactId`，仅按可公开事实编排，原键映射留审计侧；证据详情按权限裁剪。可能指认未公开主体的明细暂不发，合计、战报引用及序号不得旁泄，见 VIEW-001；记功免费，主动调查另计。
- 异常：未明归因或仅有损失锚点 → `creditPending`，无人得分或受罚；重复版本无变化；转库、借贷与虚报不算生产。
- 验收：一次核实内政金 199、粮 201，另荐举得人 1 名 → `1+2+5=8`；同一歼敌事实 250 改判 90 → 初记 +2、冲正 −2，重复冲正 0。终局月存活、守土志愿、已核实守城 1 次、功绩 45，3b 首次核实识破细作 → 3b2 加 8，C6 以 53 达标，重放仍 53；待审则 45 未达标。同月 3b 首次获准公示的责任仍排下月 C3，公审追缴仍排下月 C2。

**附表 G · §3.3，功绩点。**

| 事实 | 计分 |
|---|---:|
| 内政实际金、粮 | `floorDiv(gold,100)+floorDiv(grain,100)` |
| 歼敌 | `floorDiv(defeated,100)` |
| 荐举得人 / 识破细作 | 每次 +5 / +8 |
| 守城成功 / 失城 | 每次 +10 / −15 |

### ROLE-008 【修正】折算评定票权
- 阶段：M4；去重键 `(motionId, seatId)`。
- 输入：`weighVote(seatId: Id, initiation: Receipt, office: Role, politicalMerit: Int, fame: Int, relationPermille: Int, titleBonusPermille: Int) -> Vote`。
- 前置：议题有表决资格名册；主动提案须核对先前 W0 发起凭单与议题，自动送评定沿用原答复或案件凭单；锁定议题开始时的职位、已入账功绩、声名、议题关系系数与名号。兼任一席只投一次，普通部将、在野无表内基权，不自动列席。
- 执行：君主/都督/太守/重臣的 `baseVote` 分别为 5/3/2/1。`bonus=clamp(titleBonusPermille,0,150)` 为全部名号合计；`voteWeight=roundDiv(baseVote*max(0,500+politicalMerit)*max(0,200+fame)*relationPermille*(1000+bonus),500*200*1000*1000)`，结果为整数票，宽整数中间量只在末端取整。关系中性为 1000，不从真实忠诚反推。按选项累加，不按到达先后裁决。
- 输出：权力账写 `voteWeighted(motionId, seatId, voteWeight)`；有权与会者见计票结果，不披露隐性关系原值；仅主动提案在 W0 按附表 D 扣 1，M4 计票与裁定免费。
- 异常：缺有效发起依据不得入议或现场补收；不在名册报 `notElector`，重复票不累加；缺关系系数报 `voteInputMissing`。未达议题通过条件或平票不视为通过，保留原状；继承顺位另见 LIFE-004。
- 验收：太守功绩 250、声名 100、关系 1000、名号合计 240 → 封顶 150，`roundDiv(2*750*300*1000*1150,500*200*1000*1000)=5`；同例无名号为 5（4.5 半入）；功绩 −500 为 0。W0 余 1 发起后余 0，后续 M4 计票及重放均不再扣；无凭单的主动提案不计票、零扣。

### ROLE-009 【沿用】区分奉令、请命与抗命
- 阶段：W0；去重键 `(orderId, seatId, responseId)`。
- 输入：`answerOrder(order: Order, seatId: Id, response: Response, review: ReviewState) -> OrderStatus`。
- 前置：本席收到有效命令、未作互斥答复，满足 ROLE-004。外敌压境的强制停斗期间不新开内斗。
- 执行：奉令进入执行队列；请命送评定、暂缓该令且不扣态度；抗命记录拒行及应扣态度、功绩，战后凭已确认战果送评定追认「便宜行事」。明确抗命才触发惩处，不把断线、无预算或合法规避当抗命。
- 输出：权力账写 `orderAnswered(orderId, seatId, status)`，关系账按生效裁决写态度，功绩经 ROLE-007 记差额；当事人与获授权评定者可见；主动答复各 1 周操作。
- 异常：重复互斥答复报 `alreadyAnswered`；扣幅和追认返还量原文未定，未配置不得自填，试算见 ROLE-012。
- 验收：余 2 点请命 → 余 1、该令暂缓、态度变化 0；同令再抗命被拒，余额仍 1。

### ROLE-010 【修正】登记内斗与清明度后果
- 阶段：C3；去重键 `(factionId, monthId, sourceEventId)`，低档月效果按 `(factionId, monthId, cityId)` 一次。
- 输入：`settleClarity(governmentClarity: Int, disputes: Dispute[], unity: Bool, cities: Id[]) -> ClarityResult`。
- 前置：只读当月已成立且未记账的内斗事实，每次扣幅 3~8；同一争议的联名、投票、查证不重复计次。外敌压境触发「举国一致」，冻结新内斗，不抹除已发生事实。
- 执行：按事件序扣减，`governmentClarity=clamp(governmentClarity-sumLoss,0,100)`。结算后低于 40，每城民心当月 −1；治理只在执行系数中计 −120，不再额外减 200，不追溯已结算政令。下周席位扣点独立按附表 A。
- 输出：权力账写 `clarityChanged(factionId, governmentClarity, unity)`，城市状态由物资账消费一次民心事件；本势力按权限见结果；被动免费。
- 异常：缺扣幅或越界报 `disputeLossInvalid`，不任选区间端点；停斗期间拒绝新争斗 `unityLock`，正常军令、外敌防御不冻结。
- 验收：43 扣 3 → 40，不扣民心；43 扣 4 → 39，两城各 −1，治理清明修正仅 −120；重放不再扣。

### ROLE-011 【沿用】受理弹劾与执行裁决
- 阶段：C4；去重键 `(caseId, verdictId)`。
- 输入：`hearImpeachment(charge: Charge, initiation: Receipt, signers: Id[], politicalMerit: Int, threshold: Int, verdict: VoteResult, unity: Bool) -> Sanction`。
- 前置：W0 发起时须满足 ROLE-004，并满足以下任一条件：有效联名去重后至少 2 人，或发起人达到已配置功绩门槛；理由只限虚报、内鬼、抗命、私通、贪墨、失城；须有已生效评定结论方可处罚。
- 执行：C4 核对绑定本案的 W0 发起凭单、议题上限、证据和表决结果；待议保留，否决结案，通过只执行裁决指定的一档：申斥、削权、降职、下狱、赐死。职位变更排下次 W0，死亡交下一可用 C1，不倒写先前阶段。
- 输出：信息账写 `caseClosed(caseId, verdictId, evidenceRefs)`，权力账接收 `sanctionOrdered(caseId, sanction)`；通报与卷宗分层可见；仅 W0 成功发起扣 1 周操作，转评定、C4 裁决及结案免费。
- 异常：缺有效发起凭单不得处罚或补收；`invalidCharge`、`insufficientSupport`、`unityLock` 不产生处罚；未配置单人门槛时不开放单人分支，不影响双人联名。未确证线索不能自动定罪。
- 验收：同一人签两次且未达门槛 → 仅 1 人，不受理、不扣点；两人以失城联名、W0 扣 1、表决降职 → C4 及重放共 1 条降职令，不返还或补扣；移除凭单则 0 处罚、0 补扣。

### ROLE-012 【提案】试算政体对批准与追责的影响
- 阶段：M4；去重键 `(factionId, motionId, trialId)`。
- 输入：`decideMotion(regime: Regime, electorate: Vote[], approvals: Approval[], motion: Motion, trialId: Id) -> TrialDecision`。
- 前置：显式启用政体试验；票数取 ROLE-008，分母为全体有权席位票权，弃权不缩分母。只改变议题批准条件，不改变附表 E 的合法令优先级。
- 执行：按附表 H 检验关键议题。试验中每势力每季最多受理 3 个不同评定议题、单人弹劾门槛 50 功绩；成立的普通内斗扣清明度 3，涉及下狱或赐死扣 8，单案取高。抗命扣 `loyalty` 5、功绩 10；追认按原扣额冲正一次，不发额外奖励。
- 输出：权力账写 `motionDecided(motionId, regime, yesWeight, totalWeight, passed, missingApproval)`；关系与功绩分别按所属规则消费裁决，授权与会者见门槛和差额；表决本身免费。
- 异常：未启用不提供试验默认值；总票 0 不通过，停斗优先。政体不能豁免坐大宣抚所需评定、合法性或资源校验。
- 验收：总票 11、赞成 6、君主未签、受命都督已签的跨区调兵 → 君主制不通过、合议制通过、军府制不足 8 票；抗命后获追认 → 两项净变化均为 0。

**附表 H · 【提案】仅试算跨区调兵、重大任免两类议题。**

| 政体 | `approval` 条件 | 同票或缺签时给当事人的提示 |
|---|---|---|
| 君主制 | 君主签署 | 待君主签署 |
| 合议制 | `floorDiv(totalWeight,2)+1` 票 | 尚差若干赞成票 |
| 军府制 | `ceilDiv(2*totalWeight,3)` 票且受命都督联署 | 分列所差票数与联署人 |
