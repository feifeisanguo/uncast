# 05 · 情报与审计

[总表](00-overview.md) · [时序](../contracts/settlement.md) · [字典](../balance/units.md) · [v2 原文](../archive/rules-v2.md) §3.2、§5–8、§9.1、§11.4、§12。P0-11 归因入口：INF-005、INF-009、INF-010 → [外交](06-diplomacy.md) DIP-004 至 DIP-007。实物流与退赃只由 [经济](04-economy.md) 写入。

本册的 `weekIndex` 是跨月、跨纪元连续周序；去重键均含世界标识。`FIXED=1000`，`roundDiv` 半入远离零。`weeklyActionLimit` 是上限，周操作扣 `weeklyActionsLeft`，`cityWorkOrder` 记城任务信，`factionQuota` 记势力季额度，三者不互抵；下令在权限快照上先验后预留，结果不重复扣点。信息账保有事实引用、报表、证据、各观察者认知四层；其他账的真实值仍由原账维护。

## 谁能知道什么

### INF-001 【修正】按席位裁剪消息
- 阶段：W6；键 `(seatId,weekIndex,seq)`；同一投影函数供月封账和重连复用，不重做查证。
- 输入：`project(seatId: Id, scope: ScopeSnapshot, records: Record[], seq: Int) -> SeatDelta`。
- 前置：使用周界冻结的权限、受命范围及传达状态；C1 换主或继位后至首 W0 重冻前，新报按最近有效权限（首月为创世权限）∩ 当前行政有效范围裁剪，月令同 ROLE-001。按下表逐字段授权，非层级累加；本人、AI、托管和旁观回放均不得读取未授权原账。
- 执行：按 VIEW-001 先裁剪字段和事件引用，公开功绩与战报仅用独立 `publicFactId`，再模糊区间，最后只对可污染字段叠加偏置。L0 已封账伤亡、公开实际掷点、归属、公开名册、查实通报与公开事件摘要恒真，权威全量提交链只供审计；损失锚点只含损失，不含主谋。未触发伏兵、内应、预设火攻不入对手消息；触发后按 INF-005。敌军士气/指挥仅高扬、安定、动摇、溃散档。
- 输出：`SeatDelta(seatId,seq,visibleEvents,visibleChanges,publicEventHash)`；信息账按席位保存认知，不输出完整状态、内部键映射或秘密记录计数；系统 0 点。
- 异常：`scopeUnavailable` 拒绝私有增量，不以全量快照兜底；授权撤回不再发新私报，离线补发不得扩大当时可见范围。
- 验收：甲太守收到本城设施和与本城相关军情，不见乙城真账；同一未触发伏兵对目标无事件，触发损 30 只见损失与已获线索，无 `actorId` 或可反查命令 ID。C1 甲城归乙，乙原无权 → 首 W0 前甲乙均不收该城 L4/L5 新报，乙重连亦不补发甲的旧报。

| 视图 | 势力主 | 都督 | 太守 | 重臣 | 一般 | 在野 |
|---|---|---|---|---|---|---|
| L0 公开锚点 | 全 | 全 | 全 | 全 | 全 | 全 |
| L1 州郡人才榜 | 全 | 全 | 全 | 全 | 全 | 全 |
| L2 本国邸报 | 本国 | 本国 | 本国 | 本国 | — | — |
| L3 军情与在途 | 本国 | 本战区 | 本城相关 | 受命范围 | 本队 | — |
| L4 报表与设施 | 亲掌及经传达的遥领城 | 本战区 | 本城 | — | — | 所在城传闻 |
| L5 真账、密报、审计 | 本势力 | 限定授权 | 本城账本 | 受命卷宗 | — | — |
| L6 他方密令、他势力真账 | 禁 | 禁 | 禁 | 禁 | 禁 | 禁 |

### INF-002 【修正】收敛识人线索与态度
- 阶段：W5；键 `(observerId,personId,contactId,attributeId)`，寻访冷却跨月。
- 输入：`observePerson(fame: Int, loyalty: Int, previousLoyalty: Int, clue: Clue, contact: Contact, signs: Sign[]) -> PersonView`。
- 前置：识人不明默认开；真实五维、健康、忠诚不进席位消息。本人对同一目标寻访相隔至少 4 周；高声名不解锁态度，态度须实际接触。
- 执行：初始半宽 `initialHalfWidth=clamp(roundDiv(300-3*fame,10),5,30)`；荐举、寻访、共事同阵系数分别 750、720、650‰，有识人再乘 600‰，无则 1000‰；一次 `clueHalfWidth=max(2,roundDiv(previousHalfWidth*contactPermille*skillPermille,1000000))`，仅给线索区间。忠诚按 ≥80/60/40/20/其余映射倾心/安分/观望/离心/难测；变化绝对值 ≥5 才显方向。独立征兆 1 条标有怨、≥2 强制难测、≥3 只满足内应/开城的征兆前置。
- 输出：`personClueUpdated(observerId,personId,interval,attitude,trend,signFlags)`；信息账仅给观察者，荐举、寻访各 1 周操作，共事被动 0。
- 异常：`visitCoolingDown` 拒绝重复寻访；重复转述同一征兆不累计；不依据区间反写人物属性。
- 验收：声名 50 → 半宽 15，寻访且具识人 → 6；忠诚从 55 到 60 有接触 → 安分 ↑，两条独立征兆改示难测；周 8 寻访后周 11 拒绝、周 12 可行。

### INF-003 【沿用】计算登庸接洽分
- 阶段：W5；键 `(envoyId,personId,contactId)`。
- 输入：`scoreRecruitment(reputation: Int, relation: Int, envoyIntellect: Int, wishMet: Bool, loyalty: Int, hostile: Bool) -> ContactScore`。
- 前置：使者有接洽权限且可达，愿望与敌对按当次快照，使用真实忠诚而非观察者猜测。声望与人才榜 `fame` 不擅自互换。
- 执行：布尔成立取 1 否则 0；`delta=roundDiv(3*reputation+3*relation+2*envoyIntellect+200*wishMet-4*loyalty-150*hostile,10)`。成功阈值和后续任命条件待定，分值本身不是概率。
- 输出：`recruitmentScored(contactId,delta)` 为信息账内部结果，人物域消费；使者只见获准反馈，不见分项或精确分；接洽 1 周操作。
- 异常：`contactForbidden` 不扣点；缺结果判据不生成入仕或转籍事件。
- 验收：声望 60、关系 40、智力 80、愿望满足、忠诚 70、敌对 → 内部分 23，玩家不获忠诚数值。

## 事实、归因与审计

### INF-004 【修正】隔离四层记录并对账
- 阶段：C4；键 `(factId,reportId,version)`；同一事实可有多版报表，不重复创造事实。
- 输入：`reconcileReport(fact: FactRef, report: Report, checks: Check[], observerIds: Id[]) -> Review`。
- 前置：权威事实已存在或标待核；物资侵占以 ECO-010 原流水为准，战损读战斗结束后的实绩。核对者须有相应范围。
- 执行：3a 保存上报版本 → 3b 依战绩、审计或第三方交叉核验，另存查得证据并由 INF-010 裁定 → 3b2 由 ROLE-007 消费已核实结论记功 → 3c 为各方 `believed` 分别准备投影，按 VIEW-001 隔离公开引用。W5 只冻结当周已有凭证，不能预读月报。优先序为真实事实、确证证据、交叉情报、单一线索、污染视图；优先序不能越权。战后翻案追加更正链，不删除旧报或重记战损。C2 新凭单只供之后查证，不回填已冻结周。
- 输出：`reportReviewed(factId,reportId,version,evidenceRefs,correctionOf)`；信息账写报表/证据/认知引用，L4 看授权报表、L5 看获准卷宗；系统 0 点。
- 异常：`missingFact` 留待核，不把缺页判无罪或确证；`anchorImmutable` 禁止改写锚点。
- 验收：实损 100、上报 40、甲仅见旧报、乙战后核实 → 真值 100、旧版 40、乙证据差额 60；公开封账损失 100 后甲可见更正，兵不再减 60。

### INF-005 【修正】建立损失与归因分离的案卷
- 阶段：W5；键 `(incidentId,lossId)`；同一行为造成多笔损失可共用责任事实，不能按受害人数复制责任。
- 输入：`openIncident(incidentId: Id, loss: Loss, triggered: Bool, sourceRef: FactRef) -> Incident`。
- 前置：有实际触发的损失或已发生的违约行为；未触发伏击不构成案件理由。内部事实可知行为人，不等于受害者或公众知道。
- 执行：登记发生周、受害者、损失引用与独立归因记录 `attribution{actorId,source,confidence,establishedWeekIndex}`。初始 `actorId=null`、`source=公开锚点`、`confidence=未明`、`establishedWeekIndex=null`；具体嫌疑另存 `suspectId` 与指向线索，不从真实命令、路径或阵营猜补。无损失的违约也按行为原件建卷，不伪造伤亡。
- 输出：`incidentOpened(incidentId,lossRef,occurredWeekIndex)` 只入信息账内卷；公开 `lossObserved(loss)`，无隐含主谋的 ID、信义变动、通缉、制裁或盟友强制响应；0 点。
- 异常：`notTriggered` 不创建可诉事实；`duplicateLoss` 仅返回既有引用。公开锚点绝不能单独成为指向性证据。
- 验收：甲商队被伏击，实损 30，后台主谋乙 → 公开仅损 30，甲不能把乙或丙当疑似目标；仅布伏未触发则连损失也没有。

### INF-006 【修正】受理查证与分档明查
- 阶段：W0；键 `(applicantId,weekIndex,inquiryId)`；发起时核验，W5 只消费收据。
- 输入：`requestInquiry(applicantId: Id, caseId: Id, method: Method, cityWorkOrder: Int, scope: Scope, battle: BattleStatus) -> Inquiry`。
- 前置：受害方或获授权审计人；案发起 24 周追查窗，按 `0<=weekIndex-occurredWeekIndex<24`，不因换主、跨纪元重开。点检类明查须战斗结束；战中只准战绩对账、第三方交叉、邸报核验。
- 执行：校验方法、范围、时窗和额度后一次预留。明查 1/2/3 任务信对应证据阈值 35/65/90。阈值语义 v2 未明，试算采用 `pageDifficulty<=threshold` 才可读；可读不是自动归因。查证含点检按一项动作计，不叠收周操作。
- 输出：`inquiryAccepted(inquiryId,caseId,method,threshold)`；权力账扣 1 `weeklyActionsLeft`，明查另扣相应 `cityWorkOrder`，暗查另扣 1 `factionQuota`；信息账只给办案者受理回执。
- 异常：`battleInspectionLocked`、`windowExpired`、`insufficientBudget` 整单拒绝；未选阈值口径不得自动判明查结果。
- 验收：周 10 案，周 33 战后 2 信明查 → 1 周操作、2 信、阈值 65，试算难度 65 可读、66 不可；周 34 拒绝；战中点检不扣点。

### INF-007 【修正】执行暗查并累计风声
- 阶段：W5；键 `(cityId,inquiryId)`，同城按受理周、`inquiryId` 排序。
- 输入：`inspectCovert(inquiry: Inquiry, pages: Page[], rumor: Int, randomProfile: Mode, rollContext: RollContext) -> PageCheck`。
- 前置：INF-006 暗查收据有效；取执行前仍可查且在窗内的页，城池转让继承暗抽次数、风声和转移记录。
- 执行：按全局唯一 `pageId` 升序；零/低随机依次取前 20 页，不足循环至 20，空集取空，绝不调用随机；完全随机在非空页表登记 20 次有放回选择。保留页序，证据按原件去重。每完成一查风声 +15；本次读完达到或越过 60 触发转移账册，后查只看实际可用页。转移范围、恢复期与风声回落待定。
- 输出：`covertChecked(inquiryId,pageRefs,rumor,checkCount)`、`ledgerTransferTriggered(cityId,inquiryId)`；信息账密存，仅授权查者看查得内容，转移信号只给有权经手人；沿用受理成本，不重扣。
- 异常：`missingInquiry` 无读取；空页不造证据，已完成查次仍记风声；未登记随机点走内核回滚。
- 验收：低随机同周同账页 C、A、B，风声 45 → 读 `ABC` 六轮再 `AB`，20 页、3 个原件、0 掷点、风声 60、转移一次；重放风声仍 60。

### INF-008 【沿用】衰减流言并保留矛盾
- 阶段：M0；键 `(seasonId,observerId,clueId)`，仅季初，在生成当周事件前。
- 输入：`decayBias(bias: Int, sources: Clue[], anchor: AnchorRef) -> RumorView`。
- 前置：存在可污染线索；新流言偏置幅度 5–15、正负由已声明来源给定，不向真实层写入；零/低战略不掷骰。
- 执行：旧偏置 `sign(bias)*max(0,abs(bias)-2)`；本季新线索不提前衰减。多来源冲突分列并标「情报矛盾」，不平均；公开锚点与查实通报不受偏置污染。
- 输出：`rumorDecayed(observerId,clueId,bias,conflict)`；信息账仅更新该观察者线索，0 点。
- 异常：`protectedAnchor` 拒绝伪造锚点；同源转述不能充当独立交叉举证。
- 验收：旧偏置 −5 → −3，旧 +1 → 0，季初随后新增 +8 保持 +8；两份互斥去向并列，不给中间地点。

### INF-009 【修正】冻结可指向的归因证据
- 阶段：W5；键 `(incidentId,holderId,evidenceId,version)`，本周实际行为、查证、细作和履约对账完成后冻结。
- 输入：`freezeEvidence(incident: Incident, holderId: Id, proof: Evidence[], weekIndex: Int, monthIndex: Int, prior: Responsibility[], grants: PublicationGrant[]) -> EvidenceSnapshot`。
- 前置：区分持证方、受害方、嫌疑对象与可归责主体；核对原件真伪、来源、行为关联、主体及事发时势力责任链。归因来源限查实通报、缴获信物、密令揭示、第三方举证、公开锚点；协定原件与行为对账须经核验落为可归因来源。不得从当前任职倒推旧责。
- 执行：先按原始事实去重，再按下表判级。确证固定 `actorId`、`establishedWeekIndex`，以权威原始行为 `eventId`（不履行取独立到期事实）与事发时负责任势力生成稳定 `responsibilityId`；同一偷袭兼背刺/违约共一责任键，换证据、换案号、转述不换键。证据可由原持有人按授权向具名受领方提交验真副本，保留同一原件引用和责任键，受领方核验后才取得对应持证资格；摘要、传闻和盟友身份不自动转授。归因、持证与公示许可分别判定。待审材料只能进 C4，不得预标确证。对新旧确证逐责核验显式公示授权，首次满足下表条件时另记许可，不要求重交证据。
- 输出：`evidenceFrozen(incidentId,holderId,confidence,suspectId,actorId,establishedWeekIndex,source)` 限授权持有人；首次确证写内部 `responsibilityEstablished(responsibilityId,liableFactionId,occurredWeekIndex,establishedWeekIndex,establishedPhase,proofRef)`，本阶段首证标 `establishedPhase=W5`。责任快照另存 `publicationEligible`、`releasePhase`、`releaseMonthIndex`；未获准只入内部待公示队列。公开宣战本人的成本以已验签发主体的 `warDeclared` 与 `declarationCostRecorded` 原件共同冻结，依 DIP-006 仅准公示本人成本依据，不以损失锚点推人，亦不生成对目标的确证。信息账写，系统 0 点。
- 异常：`unboundSuspect` 降为未明；伪造、同源复印件或互相冲突且未裁定的材料不能升确证。已裁事实争议另立复核，禁止覆写历史。
- 验收：同一伏击，仅损失 → 未明；有指向乙的未核信物 → 仅可疑乙；验真且责任链指乙 → 确证乙。再收第三方同案原件不生成第二个 `responsibilityId`，对丙始终无理由。

| 证据状态 | 可用字段与最低要求 | 外交接口 |
|---|---|---|
| 未明 | 无具体可信指向，`suspectId`、`actorId`、`establishedWeekIndex` 均空 | 可查证；无针对任何人的疑似或铁证 |
| 疑似 | 具体目标及有来源的指向线索；`suspectId` 必填，`actorId`、`establishedWeekIndex` 为空 | 仅授权持有人对该目标可用疑似；不扣被疑者信义，不能据此公示归责 |
| 确证（私人） | 经核验原件绑定已发生行为与主体，`actorId` 非空，记录首次确证周与阶段；势力责任还须有归属依据 | 仅授权持有人可依 DIP-005 使用；不扣公开信义、不动员制裁，不使受害方或盟友自动持证 |
| 可公示（确证另获许可，非第四档 `confidence`） | 有权主体的显式授权或明定公示的规则覆盖该责任及其最小依据；仅获准转授不算公示 | 有势力责任链才可按 DIP-007 排期；实际发布后方可凭通报主张或制裁，不公开私证 |

**公示许可。** 默认 `publicationEligible=false`，`releasePhase`、`releaseMonthIndex` 均空。W5 冻结或 C4 的 3b 裁定首次满足确证和许可时，按 `responsibilityId` 一次置真并固定当时阶段与月序。W5 首准进当月 C3，C4 首准进下月 C3；延期、换持有人、重发或再举证均不改原 `establishedWeekIndex`、`establishedPhase`、责任键与既定排期。新许可按责任键去重，不能被旧证据的重复收据吞掉。

### INF-010 【修正】公示案件并移交迟到确证
- 阶段：C4；键 `(caseId,decisionVersion)`；跨案同一责任仍共用 `responsibilityId`。
- 输入：`publishCase(caseFile: CaseFile, frozen: EvidenceSnapshot[], decision: Decision, monthIndex: Int, grants: PublicationGrant[], applied: Responsibility[]) -> CaseNotice`。
- 前置：C3 已结束；区分原已确证、本次首证、仍不充分，另验公示授权。核对审判权限、关联方和同源赃款；不得读取下月材料。
- 执行：3b 沿 INF-009 核实；仅本次首证以本月末周记 `establishedWeekIndex`，另标 `establishedPhase=C4` 与月份，绝不伪装为 W5。私人确证留卷；新旧确证本次首获许可才记 `releasePhase=C4`、`releaseMonthIndex=monthIndex` 并移交下月 C3。公审追缴裁定交下次 C2，退赃或还贷不销案。3b2 交 ROLE-007 记功，3c 仅为获准内容准备通报，隐去密令全文、线人、私账；未明、疑似或未获准均不公示责任人。
- 输出：`casePublished(publicFactId,publicFacts)` 在 C6 成功后才为 L0；每笔本月 C3 公开扣分均须同批附 VIEW-001 最小依据，含此前已通报者。`caseId`、`decisionVersion`、`responsibilityDeferred(responsibilityId,releasePhase,releaseMonthIndex,liableFactionId)`、`recoveryOrdered(caseId,voucherRefs,finePermille,related)` 仅内部使用；信息账写公示与移交，系统 0 点。
- 异常：`insufficientProof` 留卷不定责；追查窗约束新查证，不删除已冻结事实；禁止重跑本月 C3/C2。
- 验收：月 4 C3 尚疑乙，C4 首证并准公示 → 月 4 乙未扣、C6 发通报、月 5 C3 消费一次；若月 4 W5 已获准且 C3 已记，则同一通报不再扣。若仅月 4 W5 私人确证、月 5 C4 才准 → 保留原确证周及 W5，月 6 C3 才结；始终未准则不发归责通报、不移交。

## 细作与反制

### INF-011 【修正】分轴结算窃密和暴露
- 阶段：W5；键 `(operationId,weekIndex,milestoneId)`，同一任务成果凭单只签发一次。
- 输入：`resolveSpy(operation: SpyOrder, espionageAcquisition: Int, espionageExposure: Int, authenticity: Authenticity, delayMonths: Int) -> SpyResult`。
- 前置：密令经授权、政令效能达到 650、经费已核，生效不二次折算；两轴各 0–100，独立，来源和增长函数待包定义，不借用城防或政令系数字段。目标、真假与责任人分存。追溯时长及 INF-012 可埋数量按 RNG-001：零/低档读包内确定表，完全随机按登记点在声明区间取值。
- 执行：获取度 ≥85 完整链、65–84 大部分、40–64 部分经验、<40 无；实际节点由任务清单给定，真件交 ECO-014/015，伪件仅污染认知。暴露度 <30 未察觉、30–59 疑似活动、≥60 确证活动；允许约定延迟 1–3 月追溯，按月到期才向查者交线索。确证活动不自动确证幕后势力，仍过 INF-009。
- 输出：`spyResolved(operationId,acquisitionTier,materialRefs)` 仅执行方可获准部分；`spyTraceDue(incidentId,exposureTier,dueMonthIndex)` 限到期受害方，信息账不披露主谋；密令在 W0 生效时扣 1 周操作（月密令 M4 仅挂申请、首 W0 按 ROLE-004 优先复验），持续与 W5 结算均 0，实际私费走 ECO-006。
- 异常：`missingSpyInputs` 不猜任务成果、延迟或节点；未达暴露线不得用战报或罚分旁路披露。重复周处理不重复发卷。
- 验收：获取 85、暴露 60、真件、延迟 2 月 → 执行方完整链仍受扩散滞后，目标两月后得确证活动；无主体信物时归因仍未明，任何势力不因此扣信义。

### INF-012 【沿用】布置有限伪卷
- 阶段：当月首 W0；M4 仅挂申请，两步共用 `(factionId,decoyOrderId)`，不重复布置。
- 输入：`plantDecoy(factionId: Id, bureauLevel: Int, priorExposure: Bool, nodeIds: Id[], application: Receipt, decoyLimit: Int) -> DecoySet`。
- 前置：细作司等级 ≥2 或已有一次暴露记录；有权布防，节点属于可布置工艺链。`decoyLimit` 服从创世锁定的 RNG-001、INF-011：零/低随机读包内确定表，完全随机沿用登记点结果，不因复验或重送重抽。
- 执行：M4 只锁合法申请，不生成伪本、不动周池。首 W0 冻结后、普通周令前按 ROLE-004 复验资格、权限、治理、节点、限量与预算；去重后须满足 `1<=节点数<=min(2,decoyLimit)`。整单预留成功才原子扣费并另建伪本引用，保留真实图纸与原有设施。被取走后只影响对手获准情报，不污染公开锚点、不得借伪卷剥夺真科技；投伪侵害另经证据归因。
- 输出：仅成功时写 `decoysPlanted(factionId,decoyRefs)`；信息账仅布防授权者可见，每道密令 1 周操作；未定物资费用不擅扣。
- 异常：`decoyLocked`、`invalidDecoyCount` 或复验失败均整单拒绝、释放预留，零扣、零伪本；限量缺失不默认 2，不以拆单绕过同次布置限制。
- 验收：司 1、从未暴露 → 拒绝；同等级有暴露史、确定表准 2、其余条件齐备，布两节点 → M4 零伪本，首 W0 两伪本、扣 1，真实解锁不变，窃得伪本不产生真实 `techAdvanced` 解锁。改为表限 1 仍报 2 → `invalidDecoyCount`，不截单、零扣；只报 1、首周上限 3 → 首 W0 一伪本、余 2，再交 3 费整批拒绝；首 W0 失权则零伪本、零扣。
