# 01 · 世界与时间

来源：v2 §0–2、§13。时序编号见[结算契约](../contracts/settlement.md)。

### WORLD-001 【沿用】建立统一世界
- 阶段：Genesis；每个 worldId 只允许一次。
- 输入：`createWorld(worldSeed: Seed, rulesVersion: Version, manifest: Manifest, randomProfile: Mode, creationParams: CreationParams, coefficients: CoefficientSnapshot) -> Genesis`。
- 前置：人数、席位、起始地图有效；插件验证成功；参考世界 50 城、6~8 战区，名册包选 700 或 1448 人，不把规模写死为上限。
- 执行：规范化输入；计算不含 genesisHash 自身的载荷摘要；建第 0 纪元并绑定人物席位；空位分配 AI。单人仅表示真人数量为一，运行地点不影响规则。
- 输出：GenesisCreated、首个可恢复快照；创世标识、公开名册与规则版本可见；隐藏输入留在权威端。无行动费。
- 异常：第二次创建返回 WORLD_EXISTS；跨档返回 NEW_WORLD_REQUIRED；改变有效规则按纪元契约，不能覆盖创世清单。
- 验收：同一创世输入、同一规范指令、不同执行地点 → 逐周状态相同；低随机世界直接改档 → 无写入。

### TIME-001 【修正】把战争挂在唯一周历上
- 阶段：M0 初始化，W6 后推进，第四周后必须先完成 C1–C6。以 worldId、weekIndex 去重。
- 输入：`calendarAt(weekIndex: Int) -> Calendar`；year 是从 1 开始的纪年序号，不是剧本公历年份。
- 前置：一月 4 周，一季 3 月，一年 48 周；绝对周从 0 起算。
- 执行：year=1+floorDiv(weekIndex,48)；month=1+floorDiv(weekIndex%48,4)；weekOfMonth=1+weekIndex%4；quarter=1+floorDiv(month-1,3)。War 保存交战方、目标、起始周、战线、疲劳、粮道与和谈窗口，不另走时间。按实际发生周的季节天气判逆势；春评定、夏校阅、秋战报、岁终大计不是开战限制。
- 输出：日历与公开节令；季初先衰减情报偏置，再发事件。无扣点。
- 异常：负周拒绝 INVALID_WEEK；C6 未成功不得开始下月。
- 验收：第 47 号周 → 第 1 年 12 月第 4 周；第 48 号周 → 第 2 年 1 月第 1 周；跨年 War 不换 ID。

### RNG-001 【修正】按档位选择确定性替代或登记掷点
- 阶段：任一需要抽取的规则执行前；以事件、作用对象、rollPointId、rollIndex 去重。
- 输入：`resolveRoll(randomProfile: Mode, domain: Domain, rollPointId: Id, eventKey: EventKey, rollIndex: Int, context: RollContext) -> Outcome`。domain 只允许 strategy 或 battle。
- 前置：RollPointDecl 必须含 id、domain、owner、zeroPolicy、lowPolicy、fullPolicy、range、visibility；策略缺失禁止创世，不因本局零随机而跳过检查。
- 执行：zero 两域都走确定分支；low 仅 battle 使用已声明的低随机策略，战略同 zero；full 两域使用完整策略。确定分支禁止调用随机源；非零分支用创世种子、插件行为标识、年月周、战场与单位 ID、事件归属对象 ID、点位与局部序号派生，空 ID 用保留标识。序号按稳定事件键分配，不按线程完成顺序。
- 输出：私有审计保存策略、点位、事件与实际结果，公开按席位投影；不单独消耗行动。
- 异常：未登记或错误域 → ROLL_UNREGISTERED 或 ROLL_DOMAIN，终止当前未提交阶段，保留上个有效提交；不得临时改档。
- 验收：low 下连续执行行市、命途、暗查 → 战略实际抽取 0 次；zero 下同一脚本加战斗仍为 0；未登记点位 → 提交数不增。

下表为配置约束。标“试”的替代值是试算提案，未选择参数的内容不得启用，不以默认随机填空。

| 领域与点位 | 确定分支 | 非零分支 |
|---|---|---|
| strategy 行市 | 扰动 0 | 两枚六面骰点数和减 7，再乘 20 |
| strategy 暗查 | 账页 ID 升序取 20 次，不足循环，空账不抽 | 有放回 20 次 |
| strategy 命途 | 满足条件且权重为正，按权重降序、ID 升序前三 | 按权重不放回取至多 3 项 |
| strategy 天气与世界事件 | 读剧本日历与条件，按优先级再 ID | 读内容包天气转移、事件权重表 |
| strategy 细作与伪卷 | 按获取、暴露阈值；可埋数与追溯时长由包确定表给出 | 在声明区间抽取数量和延迟 |
| strategy 围困逃兵 | 试：中档 40‰，按周一次 | 试：30~50‰ 整数均匀，按周一次 |
| battle 俘虏与战术 | 使用战斗册阈值，不用伪随机代替 | 低档与完整档须分别声明分布，未配置则阻止该包启用 |

**历史约束**：§13 列出的旧执行器、双解析器、旧离心与旧战场限额不随旧档导入而复活。旧纪元只读回放不等于运行旧规则。
