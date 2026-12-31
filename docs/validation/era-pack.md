# 汉末三十年 · content.era 1.0.0 专项验收

## 入口与边界

PLUGIN-001、PACK-001、ECO-014 的显式试验数据。`historical` 在 `yellow` 的全部包和绑定之外只加 `content.era → han-era`。清单只有 `modules.era.entry`，L0，无持久字段、读写授权、钩子、脚本或随机点；`dependencies.contracts` 要求 `content.scenario` 和 `content.register` 各为 `1.0.0`，按绑定选择，不按目录或插件名。它不是 L3 `era-anchor` 或 ERA-001 迁移器。

调用 `loadRuleset('.', 'historical', digest)` 或 `compileRuleset(packs, preset, digest)`，读取 `CompiledRuleset.era?: EraData`（[共享协议](../../protocol/era.ts)）。选中时 `months=360`，`nodes` 按 cost 再按 ID、`gear` 按 ID、逐项 `cities` 按原 ID 排序，深冻结。只给创世适配器提供数据，不赋予客户端写入进度、造兵、扣金、投影或更换存档规则的权力。道路分类仅作为该槽产地条件，不调整通行费或战斗地形。以下均为剧本试玩配置，并非对历史年份已有这些部队的断言。

## 各链与产地

每行左至右为单链；根 `requires=null`，其余指向同链直接前项。各级学力为 100、150、200，`rate=25`，即单链需要 4、6、8 次等额进度。中间节点本身是顶层的必要条件。

| 链名 / ID 前缀（后接 1、2、3） | 一级 → 二级 → 三级 | 军备与代表产地 |
|---|---|---|
| 造船 boat | 轻舟操桨 → 蒙皮护舷 → 层楼架弩 | 走舸、蒙冲、楼船分别对应三级；濮阳、下邳、建业等水路端点 |
| 山战 hill | 负粮越岭 → 编索渡谷 → 飞军穿林 | 一级山卒；三级无当飞军，牂牁、越巂、建宁、永昌 |
| 骑射 horse | 牧养战马 → 驰马引弓 → 突骑合围 | 三级幽州突骑，北平、蓟的陆路 |
| 强弩 bow | 选材制臂 → 铸造弩机 → 连发齐射 | 三级元戎弩兵，汉中、梓潼、成都的山路 |
| 抢渡 ford | 探浅标津 → 结筏架桥 → 持盾先登 | 三级先登死士，甘陵、邺、濮阳的渡口 |
| 重甲 armor | 锻铁成札 → 联札披甲 → 列阵破坚 | 三级陷阵营，晋阳、上党的陆路 |

按[黄巾剧本](../../plugins/yellow-turbans/scenario.json)逐城选择，不由编号推算。[军备原表](../../plugins/han-era/era.json)中黄巾首层水路覆盖濮阳 c17、小沛 c19、谯 c20（走舸 180 金，training 4）；山路覆盖巨鹿 c6、邺 c8、许昌 c21、宛 c41（山卒 160 金，training 4）。例：小沛—下邳为 water，巨鹿—上党为 pass。这里只验证产地和报价，不代表开局已解锁或已发放。

## 规则锁与拒绝

- `yellow` 原锁 `3bfdd88bd7c0387c8d771369351b946971f769d1d9b0537129ed8f7f29f5e602`。未选无 `era`、无 `eraAdapter`，宿主仍为 `1.11.0`。
- `historical` 锁 `e94206ce3ef473cebcb17758dc6cb4124aec4de1178e04441824c62741a1277f`。在原锁上增加绑定、`eraAdapter: '1.0.0'` 和最后一条包记录；规范化 `contentHash` 为 `75bca0d0df3ea0a78e2995c42c95cc2b376f3df5b6367b496c88dbf6ad1c05c5`。反序不变，改金价变锁。SAVE-001：`recompile` 由冻结包重算并比较完整结果，篡改派生表或包内容拒绝，不将新锁视作旧档兼容版本。
- [Schema](../../protocol/schema/plugin.schema.json) 根校验清单，`#/$defs/era` 校验数据。宿主额外检查 ID 全局唯一、六条三级链及每条末项均有军备、逐城真实端点、剧本驻将与名册 ID/姓名/登场年相符。缺绑定、重复提供、混入其他模块、越权、跨链或成环、错误报价、城市重复或无对应道路均拒绝，不修补调用方输入。

## 专项实跑

`bun test tests/era-pack.test.ts tests/plugins.test.ts tests/register.test.ts tests/road-atlas.test.ts tests/era.test.ts`：35 通过，0 失败，其中新槽 6 项。用 Bun 执行 TypeScript 严格检查（入口 `tests/era-pack.test.ts`）通过。51 项产地引用全部命中对应道路端点；与变更前逐一比对，原有 8 个预设的锁均未改变，且均无 `era` 和 `eraAdapter`。未跑全量 verify 或 simulate；本专项不覆盖新玩法的内核推进、城池实时归属、战果或界面接线。
