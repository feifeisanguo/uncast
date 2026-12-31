# 人物志 · 原版名录验收

## 插件与接口

- PLUGIN-001：独立 L0 声明包 `han-register`，唯一入口 `modules.register.entry`，提供 `content.register` 版本 `1.0.0`。预设同时选包和绑定 `"content.register": "han-register"`，不要求剧本模块。未选名录时不增加锁字段；选择后按原数字 ID 升序规范化，由原宿主锁定绑定、清单、实际内容及 `registerAdapter: 1.0.0`。不变更宿主版本。使用其他内容重编后锁不一致，不能替换旧档。
- `engine/plugin-host/register.ts` 的 `registerOf(rules: CompiledRuleset): Person[]` 返回独立副本，未启用返回 `[]`。未绑定、竞争提供者、缺文件、空表、重复 ID、未知或缺失字段、异常类型、总和不符、越权声明均拒绝，不把损坏的名录当作未启用。数据协议见 `protocol/schema/register.schema.json`。
- `web/HeroBook.vue` 接收 `year: number`（当前公元年）、`people: Person[]`（展示类型从 `web/person.ts` 导入）。空表隐藏按钮。每页 24 人，可按原 ID 精确查找，或按姓名、战法、技能、称号、特性查找；可叠加原表势力和登场状态筛选。同名按 ID 分列。详情中空值显示“未记载”，不替换为零。
- 图鉴不读取世界、席位、事件或命令，无钩子、状态和账本写入。不是 INF-001 的实时情报，也不创建 LIFE-001 履历。原表势力不等于 184 年城池归属，不依据生卒、势力、登场推断当前任职、所在、存活或可招募性。

## 来源与独立向量

只读比对用户原版 `generals.json`、`dataset.json` 的 `generals` 与已有 `register.json`，三者逐字段相等。`factions.json` 与 `dataset.json` 的 `factions` 一致，`generalFactions` 各组原 ID 序列与人物表匹配。运行及自动测试不读取桌面文件。原人物数组经项目 `canonical` 编码的 SHA-256 为 `b5bcb22c0ae840dbec60289e24bbbec126027f792a82d5f15ab4d20246689b71`。

- 857 个 ID、853 个不同姓名，最大 ID 10069。李丰 #917、#918、#919 均保留。相性空值 108 条。
- 只比较 `appearYear <= year`。184 年已登场 291 人、未登场 566 人；其中原表魏且已登场 51 人。诸葛亮 #441 于 209 年切换。刘胄 #948 原表为 189 年生、184 年登场，保留这两个独立值，不修订原表。

## 复验

- `bun test tests/register.test.ts`：5 项、76 个断言通过，覆盖保真、未选隔离、反序、重编、拒绝、搜索与年份边界。`bun run typecheck`、`bun run simulate` 通过。
- 实际 `loadDynasty('.')` 返回 184 年、60 城、857 人。本机浏览器桌面视口验证首页 24 条、共 36 页，检索李丰出现三项，#917 详情可读。360 × 720 移动视口验证列表、详情无横向溢出；筛已登场后显示 291 人、13 页，可以翻到第 2 页。
- 并行开发时 `bun test` 与 `bun run verify` 各为 651 通过、1 失败：`tests/gameplay.test.ts` 将全仓插件数量固定为 18，实测 20；未改旧用例和预设。单跑 `bun scripts/verify.ts` 当时被另一在建包 `field-orders` 缺少清单阻断。以上为工作区当次结果，不代表整仓已通过。
