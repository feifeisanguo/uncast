# 06 · 外交与信义

[总表](00-overview.md) · [时序](../contracts/settlement.md) · [字典](../balance/units.md) · [v2 原文](../archive/rules-v2.md) §2、§4.3、§7–8、§9.2、§12。P0-11：**责任确证且显式获准公示，才结算公开信义；受害者是否有理由宣战另判。** P2：DIP-009 弹性履约试验，默认关闭。证据唯一入口见 [情报](05-information.md)，金粮清算见 [经济](04-economy.md)。

`monthIndex` 与 `weekIndex` 是从 0 起的连续月序与周序，所有键含世界标识。`FIXED=1000`，`roundDiv` 半入远离零。条约及义务状态由关系账写，证据、理由和公开信义由信息账写，通行图、战争与物资各消费事件；跨域不直接改值。外交不吃政令效能。指令须先验权限、额度、审批、目标，后预留；月令按动作表耗 `factionQuota`、0 周操作，独立周令从 `weeklyActionLimit` 对应的 `weeklyActionsLeft` 扣 1，未定额度不可推定免费。

## 缔约、握手与通行

### DIP-001 【修正】登记有约束力的条款
- 阶段：M1；键 `(treatyId,revision,partyId)`，草案版本不可覆盖已签正文。
- 输入：`draftTreaty(parties: Id[], clauses: Clause[], term: Term, disclosure: Disclosure, proof: ArchiveRef) -> TreatyDraft`。
- 前置：有谈判授权；正文载明缔约方、生效月、期限与终止、逐项义务、违约代价、退出条件、第三方条款、公开或秘密、证据存档；无义务或无代价须显式声明，不能留空猜值。
- 执行：规范化缔约方及条款 ID，绑定义务人、受益人、标的、履行窗口、核验凭单及正当免责条件；多方协议拆明确的责任边，不默认为第三方担保。口头承诺只作谈判记录。M2 承诺、M3 揭示沿总时序，草案不是通行证或开战令。
- 输出：`treatyDrafted(treatyId,revision,partyIds,clauseIds)`；关系账存草案，信息账存证据索引，仅谈判方可见；谈判记录本身不执行月令、不扣操作。
- 异常：`incompleteClause`、`unauthorizedParty` 拒绝强制条款；未同意的第三方无义务。
- 验收：甲口头许乙借道 → 无边、无失约罚；书面约定但缺终止条件 → 不能进入有效条约；双方完备草案仍须匹配。

| v2 §8 协议族 | 最小履约对象及边界 |
|---|---|
| 停战、互不侵犯、和平条约 | 明确停火方、时间、禁止行为及是否终战；停战不自动移交城池 |
| 同盟、共同讨伐、援军协定 | 明确敌我、目标城/战区、行动、有效周与到达要求；同盟不传递 |
| 借道 | 约定道路、对象、起止与撤权；不授征税、驻军占城权 |
| 商贸互通、见闻互市 | 约定路线、关税与互市权益；科技见闻按 ECO-014，不等于军事通行 |
| 割地、借粮、赔款 | 指定城或物种、数量、交付方与期限；归属交 C1，实款粮走物资凭单 |
| 宗藩、附庸 | 仅执行明列的贡赋、保护或参战义务，不继承对方其他条约 |

### DIP-002 【沿用】匹配双方协定令
- 阶段：M4；键 `(treatyId,partyPair,targetId,actionType,monthIndex)`，同键只能形成一次握手。
- 输入：`matchOrders(draft: TreatyDraft, revealed: AgreementOrder[], validWeeks: WeekSet, etaWeekIndex: Int) -> Agreement`。
- 前置：M2 只广播提交状态与指令哈希，M3 已验揭示；双方同正文版本、反向身份、同生效月与授权，期限有效。`partyPair` 按势力 ID 排序，目标须区分城和战区。
- 执行：按协议 ID、双方势力、目标、行动类型、月份精确配对，校验双方认可的 `validWeeks`、预计到达周 `etaWeekIndex` 和担当。匹配后依约定生效月激活，周层核验实际履行；不匹配不得以相近地点或另一盟友代签，不成立违约。默认一对一禁止传递。
- 输出：`agreementMatched(treatyId,obligationIds,validWeeks,etaWeekIndex)` 或 `agreementUnmatched(orderId)`；关系账记状态，公开条约按约公示，秘密仅缔约方；单方落空向相对方暴露该项意图，不公开整份密约。按原月令计费，握手不再扣点。
- 异常：`mismatchedTerms`、`outsideTerm` 不激活、不扣信义，释放未执行的履约物资预留；无效揭示按提交契约处理，不生成违约事实。
- 验收：甲乙同指城 X、援军、第 3 月、有效周序 8–11、预计 10 → 一个义务；乙改城 Y → 不匹配、无信义损失；乙丙有同盟不使甲丙成为盟友。

### DIP-003 【修正】在周界切换通行权
- 阶段：W0；键 `(treatyId,clauseId,transitionId)`，每次生效、到期、撤回各一次。
- 输入：`applyAccess(clause: AccessClause, notice: Notice, weekIndex: Int, routes: RouteRef[]) -> AccessChange`。
- 前置：已匹配且在约定范围。盟友通行须有同盟通行或有效借道；盟友主动撤回须提前 1 月预告，正常到期依正文。中立有费或借道仍须满足治理册通行条件。
- 执行：核对有效周、终止条件和预告到期；权限实际变化才发图变更。新令禁用失效边，已在途仍合法则继续，否则改道，无路就地驻扎。寻路、`mapVersion`、到达周、补给线和政令效能同步更新归治理/战争分册，不另算路径。
- 输出：`accessChanged(clauseId,edgeIds,effectiveWeekIndex,allowed)`；关系账记授权，地图域刷新；当事方看条款，受影响者只见获准通行结果；系统 0 点。
- 异常：`noticeTooShort` 不提前撤权；实际封路属地图事实，不能以合同强行穿越敌控或封锁，是否违约另核。
- 验收：持续有效的盟友通行权月 2 首周预告撤回 → 月 2 仍可通，月 3 首周生效；在途无合法替路则驻扎，不瞬移、不自动判撤援。

## 责任、宣战与信义

### DIP-004 【修正】记录违约候选而不公开扣分
- 阶段：W5；键 `(obligationId,occurrenceId,behaviorRef)`，以当周 W0 权利快照对账，在 INF-009 冻结前完成。
- 输入：`checkPerformance(agreement: Agreement, behavior: Behavior[], war: WarSnapshot, receipts: Receipt[], weekIndex: Int) -> Performance`。
- 前置：核对事发时关系、战争状态、是否已宣战、条约范围和实际行为；同一行为可命中多条款。战损、袭击、通行与交付使用原始凭单，非上报数字。
- 执行：有效期内按约核验出兵、到达、交货、撤军与禁止行为；未到期可履行记进行中，满足记已履，正当免责记豁免，禁止行为发生或到期实缺才记候选。启用 DIP-009 时先取其履约判定。命中背刺、偷袭、撤援等多个标签仍绑定相同行为原件。无条约袭击同样走 INF-005，不要求先有协议。
- 输出：`performanceObserved(obligationId,status,behaviorRef,occurredWeekIndex)`；关系账记事实状态，信息账接内部 `breachCandidate(incidentId,behaviorRef,labels)`，只给授权方履约回执；不改公开信义、档位、盟约推荐、通缉或制裁，系统 0 点。
- 异常：`missingReceipt` 待核，不把缺失数据当已证实违约；未触发伏击、未达期限的迟到风险、单方落空不构成已发生违约。
- 验收：承诺周 12 前抵达，周 11 尚在途 → 进行中；周 12 已核实按兵不动且无免责 → 候选；仅有损失锚点时即使后台知道责任者，公开信义差值仍为 0。

### DIP-005 【修正】按持证方和具体目标判宣战理由
- 阶段：M1；键 `(claimantId,targetId,incidentId,evidenceVersion)`，谈判期只评估已可见证据。
- 输入：`classifyCause(claimantId: Id, targetId: Id, evidence: EvidenceView, incident: IncidentView, context: Context) -> Cause`。
- 前置：主张方须获授权持有相应线索或证据；已发布的通报只按其中可核实的公开事实使用。行为实际发生且符合下表时空及权利条件。事实成立、归因可信、持证资格三者分别判；后台确证不得代替主张方持证。
- 执行：先排除合法行为，再以证据与行为类别两者较弱者定上限。铁证须确证且责任链指向目标；疑似须 `suspectId=targetId` 且具该事件的具体指向线索，或确证指向目标但类别最高只到疑似。未明、无关目标、未触发伏击均不给理由。无理由仍可显式选择罗织，绝不自动转成疑似。
- 输出：`causeClassified(claimantId,targetId,incidentId,strength,proofRefs)`；信息账限主张方，铁证/疑似/无理由只作预览，不扣任何一方信义；0 点。
- 异常：`targetNotSupported`、`proofNotHeld` 不暴露真实主谋或他人持证状态，对外统一为无可用理由；伪造证据不得获铁证。
- 验收：INF-005 的甲损 30，未明 → 对乙丙均无理由；新得指向乙线索 → 仅对乙疑似；甲取得确证乙伏击的信物 → 对乙铁证，对丙仍无理由。

| v2 §8 行为边界 | 主张方理由上限 | 责任方罚项（非宣战者成本） |
|---|---|---|
| 窃卷、毁卷、投伪卷、私通内鬼、暗杀君主/重臣/使者、诱捕将领 | 确证归因后铁证；仅证明细作活动不足 | 不从理由反推罚值；内应暴露须查实，数值待定 |
| 背盟、违反停战/互不侵犯/借道/商贸互通 | 有效条款及已核行为，确证后铁证 | 按条款一次；协定令生效后改攻盟友为背刺，取双倍条约罚 |
| 和平、停战、同盟期未经宣战主动袭城、驻军、在途部队或运输队，包括借赴援夺城 | 偷袭实际发生且归因确证为铁证 | 25；与背刺、同一违约取高不叠加 |
| 和平、停战、借道期间伏击在途部队、使者或商队 | 已触发且确证为铁证；有具体线索才可疑似 | 不宣而战 25；未触发 0 |
| 冒印、伪造调令、截留或篡改军令 | 原件、信物或查实通报能绑定主体才为铁证 | 20 |
| 共同讨伐或援军协定生效后按兵不动、擅撤 | 协定令与实际周行为核实后铁证 | 20；同一条约罚不重扣 |
| 经济侵害 | 按下表，凭约及人证物证确证可为铁证；指向性传闻至多疑似 | 有约依约；正当战术或主权行为不罚 |
| 争议城占据、越界驻军、擅闯关隘、私设榷关 | 具体线索至确证，疑似至铁证 | 不新增未定义罚值 |
| 公开谶语辱骂、伪信挑拨、悬赏君主、公开庇护叛臣 | 即使可归因也至多疑似 | 不新增未定义罚值 |
| 无理由、伪造证据 | 罗织，不产生真实受害证据 | 主动宣战成本见 DIP-006，伪造揭穿反噬另待定 |

| 经济情形（按事发时双方关系） | 判定 |
|---|---|
| 交战双方战时断商道 | 正当战术，不另扣信义；中立第三方的独立条约另验 |
| 平时占据或封锁节点、劫商队、决堤断漕、断水源 | 阻断内容包 `isPublicTradeRoute=true` 的公用节点/道路才按公用断商道；非公用但约定保障的路线按条款违约，不扩大公用标记 |
| 有效商贸互通期无故拒市、截留过境货、单方加税 | 依约定范围判违约；有正当事由且符合免责条件不判 |
| 无约拒市、境内闭关榷关 | 一般属主权行为；控制公用节点且无正当理由拒市可构成经济侵害，不虚构条约；阻断已约定路线仍按约 |
| 合法索赔、商路制裁 | 可不宣战而主张赔偿、禁运或断交，须过 DIP-008；不自动改变战争状态 |

### DIP-006 【修正】执行宣战并区分两方责任
- 阶段：M4；键 `(declarationId,claimantId,targetId)`，同一开战行为只结算一次。
- 输入：`declareWar(order: Declaration, cause: Cause, alliances: Agreement[], snapshot: Rights) -> DeclarationResult`。
- 前置：已提交并揭示，宣战权限、额度、目标合法，复核证据版本和可用性；不接受对任意目标套用别人的理由。理由失效须重新选择，不静默升级成本。
- 执行：铁证宣战成本 0，有效且适用的盟友有参战义务；疑似宣战者成本 5，盟友可拒；显式罗织成本 20，给对方讨伐理由，伪造揭穿另走确证，反噬值待定。公开宣战行为本身的责任主体明确，生成独立行为凭单交当周 W5 核证，本条显式准予公示宣战者本人及其成本的最小依据；不得用此宣战反证目标有罪。后续查实原案不重收或倒改宣战成本。
- 输出：`warDeclared(declarationId,claimantId,targetId,effectiveWeekIndex)`、`declarationCostRecorded(declarationId,claimantId,cost)`；战争域接开战，信息账留待 C3 的本人责任，关系账发合约范围内通知；公开宣战不公开秘密证物；按月令耗额度，0 周操作。
- 异常：`invalidCause` 拒绝把未明当疑似，`staleCause` 不强扣 20；未有效宣战而主动偷袭另建事实，不伪造宣战令。
- 验收：甲持指向乙的疑似线索宣战 → 甲待扣 5、乙 0、盟友可拒；相同材料改宣丙按疑似拒绝，甲显式选择罗织宣丙才待扣 20 并给丙理由。

### DIP-007 【修正】按确证责任事实一次结算信义
- 阶段：C3；键 `(liableFactionId,responsibilityId)` 全历史唯一，月批键 `(monthIndex,liableFactionId)`；不按证据、罪名、卷宗、目击者或月份重复计罚。
- 输入：`settleCredibility(monthIndex: Int, credibility: Int, frozen: EvidenceSnapshot[], deferred: Responsibility[], applied: ResponsibilitySet, monthlyCap: Int) -> CredibilityClose`。
- 前置：必须有实际行为、确证主体、可核势力责任链、稳定 `responsibilityId` 及 INF-009 的显式公示许可 `publicationEligible=true`，含已核的公开宣战本人责任。仅按首次可公示时点取件：`releasePhase=W5` 且 `releaseMonthIndex=monthIndex` 的冻结件，或 `releasePhase=C4` 且 `releaseMonthIndex=monthIndex-1` 的移交件。不以首次确证周或阶段代替许可，不读本月 C4。
- 执行：排除未明、疑似、未获准公示及已结键；私人确证不占上限、不标已结。按 `responsibilityId` 分组取最大适用罚项，背刺用条约基罚两倍而非所有罚项翻倍，偷袭/伏击 25 与同事实背刺等取高。独立行为才求和。按 `(occurredWeekIndex,responsibilityId)` 排序留内部明细；`deduction=min(credibility,monthlyCap,sumOfMaxima)`，`next=clamp(credibility-deduction,0,100)`；全组标已处理，封顶截断不换案号补扣。档位 ≥80 卓著、≥60 可盟、≥40 观望、≥20 难信、其余共伐之。
- 输出：信息账原子写 `responsibilityApplied(responsibilityId,liableFactionId,assessed)`、`credibilityClosed(monthIndex,factionId,deduction,next,tier)`；C4 准备通报，结算月 C6 同批发布公开值、档位与每笔最小依据（`publicFactId`、责任势力、行为类别、适用罚项），不发内部键或私证。获准前不预扣、不冻结可见余额、不改公开排序、推荐或信义预测、不发占位事件；系统 0 点。
- 异常：`missingLiability` 留卷查证；`missingPenaltyConfig` 阻止有关结算，不把缺失的月上限或罚值当零；缺公示依据不得单发扣分，重放返回原收据。C4 首次获准只排下月，绝不倒跑 C3。
- 验收：乙 90，示例条约基罚 20、月上限 50；均在 W5 确证并获准公示，同一偷袭兼背刺且两份证据 → `max(25,40)=40`，另有独立截令 20 → 合计 60、实扣 50、余 40 观望。次月再举证仍 40；若首案至本月 C4 才确证并获准且无截令，本月仍 90、下月 C3 才降至 50。仅私人确证则始终不入公开罚分，直至显式获准。

## 制裁与弹性履约

### DIP-008 【修正】按公示证据发动制裁
- 阶段：M4；键 `(campaignId,sponsorId,responderId,responseType)`，同次动员只计一次疲劳。
- 输入：`mobilize(notice: CaseNotice, request: SanctionRequest, responder: Id, mobilizationCount: Int, baseWillingness: Int) -> SanctionResponse`。
- 前置：确证违约且已公示必要证据，发起方有宣战、索赔或号召讨伐资格，第三方独立响应。背刺受害方须按 DIP-005 持有足以归因的证据才有铁证，第三方凭已发布的公示可获讨伐理由；秘密草案、未归因损失或他方私人确证不触发。
- 执行：依次核验通报、诉求、第三方响应及权限，再发禁运、断交、联合出兵或割地赔款请求。对同一势力的第 4、5、6 次及以后动员意愿分别按 700、500、300‰，前 3 次不减，`roundDiv(baseWillingness*rate,1000)`；计数范围与重置周期待定，试算以同一被制裁势力跨月累计、不重置。意愿不等于强派军队。
- 输出：`sanctionRequested(campaignId,targetId,noticeId)`、`sanctionResponded(campaignId,responderId,decision)`；关系账写响应，公开部分可见，战争、地图、物资按自身阶段执行；月令按动作表计，不额外扣信义。
- 异常：`noticeRequired` 未实际公示不得发动制裁或强制第三方；`duplicateMobilization` 不刷计数，割地和赔偿未执行前不改归属或余额。
- 验收：仅丁私人确证或已获准但尚未发布 → 制裁 0、动员计数不增；已有合法公示、基础意愿 80，第 3/4/5/6 次 → 80/56/40/24；同一号召三方回复仍算一次，经济索赔未宣战不生成战争。

### DIP-009 【提案】按约定宽限期核验弹性履约
- 阶段：W5；键 `(obligationId,windowId,weekIndex)`，作为 DIP-004 的可选前置判定，不另发第二项处罚。
- 输入：`flexPerformance(clause: FlexClause, accepted: Receipt[], disruption: RouteEvent, weekIndex: Int) -> Performance`。
- 前置：双方在 M1 明签可分批的援军或借粮义务、同单位目标量 `required>0`、原截止周 `dueWeekIndex`、最低比例 `minimumPermille`、宽限 `graceWeeks` 与免责事由；试算 800‰、1 周，不适用于停战、偷袭、背刺等禁止性条款。未启用或未签则严格按原约。
- 执行：只累计受益方验收且未在别约抵用的净到达量，按原货单/军团去重。足额即完成；截止时仅当 `delivered*1000>=required*minimumPermille` 且有可核验、非义务方自致的断路或闭关凭单，才准一次宽限至 `dueWeekIndex+graceWeeks`。宽限不免余量、不自动延长借道，不得连续续期。到期仍缺或主动撤援转候选；违约归因仍走 INF-009、DIP-007，不按缺口自动扣分。
- 输出：`performanceWindowEvaluated(obligationId,delivered,remaining,effectiveDueWeekIndex,status)`；关系账记一次窗口与履约凭单引用，双方可见，信息账只接逾期候选；系统 0 点，实物由物资账核销。
- 异常：`invalidFlexClause` 拒绝零目标、越界比例、负宽限或模糊单位；未实收、仅报预计到达、自行封路或重复凭单不能换宽限。
- 验收：约周 12 交 100 粮，试算 800‰、宽限 1 周；实到 80 且第三方封路 → 延至周 13，补 20 即完成；补 19 → 仅一条缺 1 候选。周 12 实到 79、无断路证明或试验关闭时均不延；重放 80 的收据仍只计 80。

## P0-11 联验表（各行独立，除注明外无其他变动）

| 输入及证据时点 | 主张方可用理由 | 公开结算断言 |
|---|---|---|
| 甲损 30，仅公开锚点；内部行为人分别换乙、丙 | 均不能指定目标，未触发更无理由 | 两次可见损失、信义值、档位、制裁提示一致，无责任字段 |
| 甲仅持指向乙线索，按疑似宣乙 | 不能改指丙；不强制盟友 | 本人宣战经 W5 核实后甲 C3 −5，乙不扣 |
| 乙伏击，本月 W5 确证并获准公示，月上限试设 50，乙初值 90 | 甲持证可按铁证；第三方须有授权依据 | 本月 C3 乙 65，C6 同批发最小依据；C4 制备通报及下月重复举证不再扣 |
| 同一伏击只在本月 C4 首次查实并获准，乙初值 90、月上限 50 | 公示后方可依通报主张 | 本月 C3 乙 90，下月 C3 乙 65，无回写 |
| W5 确证并获准；同一行为有多个损失、两路证据又兼背刺，条约基罚试设 20，月上限 50 | 多证共用责任事实，不重复造战争 | 乙 90 → 50，非 25+40；另一次独立行为才有新键 |
| 和平伏击甲损 30，月 4 W5 仅丁持私人确证，幕后乙/丙互换，二者各 90、月上限 50 | 丁可依证使用；未转授，甲与盟友均无铁证、无制裁 | 旁观席均为 `(90,90)`，完整增量、序号、排序、推荐、理由与公开摘要相同 |
| 上例主谋乙，月 5 C4 才准公示 | 原确证仍为月 4 W5，沿用原责任键 | 月 5 C3 仍 90；月 6 C3 只扣 25，C6 以 65 同批附最小依据；重复公示、重放均不再扣 |
| 同案改在月 5 W5 首次获准 | 不重置确证时间 | 月 5 C3 即扣至 65；缺月上限则 `missingPenaltyConfig`，不得默扣 |
