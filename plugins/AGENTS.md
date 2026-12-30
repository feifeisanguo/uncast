# 插件贡献规范 · protocolVersion 1

先读 [根协作规范](../AGENTS.md) 与 [架构](../docs/architecture.md)。这里所有一级子目录平等。无 official、content、ai、community 分区。发现入口只认 `plugins/<任意单层目录>/manifest.json`，以声明 id 为身份；不能因为改文件夹名改变结算结果。插件内部可按模块建资源目录。

1. 清单必须声明 `description`（非空单行文本，≤1000 Unicode 码点，前后无空白，说明插件增加的玩法或数据，不授予信任），并声明 id、version、protocolVersion、可选 metadata、modules、dependencies、provides、state、capabilities 等，具体支持字段以 [协议](../protocol/plugin.ts) 与 [Schema](../protocol/schema/plugin.schema.json) 为准。一个插件可同时包含多模块，不使用单一 kind 控制分类。作者标签只用于展示；信任、可执行模块和权限由宿主控制。未支持模块明确拒绝，不能假装运行。只读声明数据，不自动 import 未授权源代码。
2. `modules` 是能力入口，路径相对本插件，禁止绝对路径、上跳、链接逃逸。规则只产出获准效果；不得直接写世界、交叉访问其他包私有字段或通过脚本读环境。引用通过声明依赖、能力绑定、授权查询与稳定事件；不得隐式依赖扫描顺序。数据层未开放功能不能自行扩权。
3. 新插件不应修改 CLI 和内核注册列表。预设在 `presets/` 显式选择 ID 与能力提供者；锁定实际版本、实现、有效数据与参数。新增操作符须由宿主先定义语义、阶段、权限、输入校验、成本、去重键和验收；改动行为须更改实现版本。无公开批准的影响不得投影。
4. L0 无持久状态；L1 登记随机点；L2 自有持久字段；L3 影响核心边界、不可卸载。等级由宿主复核而非自报。严禁替换 battle_resolve、时钟、守恒与最终权限。装卸只可在符合 [插件与纪元契约](../docs/contracts/plugin.md) 的边界进行；首版冻结期间不开放动态装卸。
5. 贡献时提供合法预设、至少一个正常算例与一个拒绝样例，验证换目录/反序不变、错误不污染原世界，报告可见性和回放影响。执行 `bun run verify`。不能把缺功能的空包列为可用玩法。优先复用受控数据格式，TS 仅用于可信实现，保留迁移 Rust 的协议案例。

## 当前开放子集（d4.5）

L1 仅允许 [weather-watch](weather-watch/manifest.json) 所示的 W5 私有策略天气点，L2 仅允许 [field-journal](field-journal/manifest.json) 所示的自有计数字段。点位 ID、策略、版本和权限、计数事件窗口按宿主复核。新增包仍放 plugins 下单层。不得把两种能力解释成可执行任意规则或读取任意事件载荷；L3 限宿主核准的 [era-anchor](era-anchor/manifest.json) 固定时序声明，不能替换解析器或卸载。热换及迁移只按[纪元验收](../docs/validation/d45-era.md)开放已支持的等价检查、封印和迁移，禁止插件脚本运行时。
