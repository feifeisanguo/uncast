# 插件与内容包契约 · v2 §6、11

### PLUGIN-001 【修正】检查清单与扩展能力
- 阶段：Genesis、EraSeal 前或拟热替换前；以候选 manifestHash 去重。
- 输入：`validateManifest(decls: PluginDecl[], coreVersion: Version) -> ManifestResult`，返回 orderedPlugins、fieldOwners、registeredRolls、manifestHash。Draft 4 可执行协议清单必填 `description`（非空单行、首尾无空白、≤1000 Unicode 码点），仅作介绍，不改变信任、权限或哈希以外的业务含义；具体运行协议声明含 id、version、protocolVersion、description、metadata、modules、dependencies、provides、state、capabilities。规则规格中的 behaviorHash、bundleHash、stateTier、execType、slot、requires、conflicts、replaces、ownedFields、rollPoints、coefficients、hooks、unloadPolicy、capabilities 仍是后续完整宿主的目标，当前编译器仅接受已开放子集。
- 前置：ID 唯一；内容包仅数据，禁止夹带脚本；patch 只写声明修正，strategy 只替换开放阶段实现，battle_resolve 永不开放。
- 执行：规范化 → 依赖拓扑排序（就绪者按 ID）→ 冲突与替换合法性 → 同槽互斥 → 字段归属 → 系数命名空间 → 随机点、引用和能力校验 → 清单摘要。核心顺序、权限、地图或种子派生参与者为 L3 不可卸载；否则持久字段为 L2、仅掷点为 L1、其余纯规则为 L0。战斗内容按原约定至少 L2 管理。权限能力不随标签降级。
- 输出：有效清单、只读字段归属、动作及钩子注册表；版本和公开内容可见，非玩家操作。
- 异常：循环依赖、重复所有权、缺策略、越权槽、未解析引用、降级声明 → 整体拒绝，旧清单不动。
- 验收：同一清单反序输入 → 同一加载顺序与摘要；两个包声明同一持久字段 → FIELD_CONFLICT。

### ERA-001 【修正】切换规则并保留历史
- 阶段：C6 后、下一 M0 前；同一 eraId 只封一次。
- 输入：`transition(currentManifest: Manifest, candidateManifest: Manifest, snapshot: EraSnapshot, unloadPlans: UnloadPlan[], readyPeers: Id[]) -> ActiveEra`。
- 前置：装卸冷却已满 12 月；L3 禁卸；全部参与结算的节点就绪；先验证迁移与快照可读。创世清单永远只读。
- 执行：仅展示资源不进入结算；行为等价且兼容性验证通过、全体同步到相同新 bundleHash 才可在边界热换，保留替换记录。行为改变、卸载或切换地域/兵种/战法/科技内容必须先 EraSeal 和完整 EraSnapshot，再执行 freeze、linear_decay(N) 或 settle_out 的字段迁移并建立只读 Legacy 视图。旧链冻结，追查窗不重置。
- 输出：新纪元或版本记录、迁移清单与公开版本；不改旧提交，非玩家行动。
- 异常：仅作者声明等价不足以热换；迁移未覆盖存量单位或缺参与方确认 → 保持旧纪元，不能半切换。
- 验收：替换科技树即使 ID 不变也走封存；旧案过 23 周换包再过 1 周 → 按原 24 周边界处理。

内容包具体字段见[场景](../balance/scenarios.md)。
