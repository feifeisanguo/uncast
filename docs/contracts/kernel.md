# 内核契约 · v2 §0–1、11–12

### KERNEL-001 【修正】从冻结输入生成一次提交
- 阶段：W6 或 C6；同一 worldId、eraId、commitKind、periodId 只成功一次。
- 输入：`reduce(previousState: State, canonicalIntents: Intent[], activeManifest: Manifest, coefficientSnapshot: CoefficientSnapshot, calendar: Calendar, deterministicContext: KernelContext) -> KernelOutput`，返回 nextState、domainEvents、ledgerChanges、auditRecords、commitMetadata。
- 前置：输入皆为不可变快照。超时、断线、重连被适配器转为有序事实；禁止在内核读取墙钟、线程完成顺序、本地路径、系统随机源和 UI。
- 执行：验指令 → 按[结算阶段](settlement.md)求值 → 分账检查 → 规范序列化 → 原子提交 → 按席位投影。实体、属性、动作、结算钩子、条件为五个原语。跨账只传事件，各账分别生成差量，同一事务全成或全拒。
- 输出：物资拥有库存与行市，权力拥有职位、预算与政绩，信息拥有证据、信义和认知，关系拥有忠诚、离心与履历。世界与战场实体的状态由相应核心模块写，不能另设影子库存。提交元数据公开，私有事实按投影；不收费。
- 异常：负库存、重复键、非法随机、投影越界、溢出或无定义的裁决 → 提交前停止，不修改已封账状态。
- 验收：互不相关的战场倒序完成 → 规范事件和状态摘要一致；一笔转账任一侧失败 → 两边都没有变化。

**规范化**：UTF-8，无 BOM；禁止浮点、未定义字段与重复键；键和标识按 UTF-8 字节升序，整数以十进制最短形式，不写负零；数组保序，集合先按规则键再按唯一 ID。排序相同不能用插入时间破同分。提交事件键 (year,month,weekIndex,battleId,eventId)，无战场使用保留空 ID；eventId 由阶段、稳定源 ID 和局部序号生成，不能使用并行自增。先按阶段求值，展示排序不能改变因果。

### STACK-001 【修正】统一修正栈
- 阶段：各规则求值内部；按 targetId、targetStat、sourceId、effectId 去重。
- 输入：`applyModifiers(baseValue: Int, modifiers: Modifier[], dimensionOrder: Id[], externalPolicy: StackPolicy) -> Int`；每项含 dimension、operation、valuePermille、priority、sourceId、declarationIndex。
- 前置：声明维度与可操作目标；显式覆盖同优先级冲突在加载时拒绝。默认顺序为优先级降序、拓扑序、声明序、ID。
- 执行：每维先选唯一显式覆盖基值，否则取 1000；合并同维增减，再合并显式乘项，维度终值夹 500~1500；跨维乘算保留完整分子分母，末次 roundDiv。若子规则直接写明独立边界，优先依该边界。治理内部 executionPermille 仅按 GOV-001 夹 300~1100，禁止先夹至 1000；最终 governanceEfficiencyPermille 才夹 250~1000。对可执行动作按档应用至多一次，不套通用夹限。逆势、战争疲劳、包围度、断粮等级、行市、声名初始区间须由目标声明如何使用，不可默认相乘。
- 输出：最终值与私有来源明细；对外只给允许的原因，不独立写账或扣点。
- 异常：未声明叠乘、重复执行因子、精度不足 → INVALID_STACK；明确使用宽整数或任意精度整数，禁止中途浮点。
- 验收：同维 +400、+300 → 1500；再乘另一维 800，基值 100 → 120；治理 300 不自动提升至 500。
