# d4.5 · PLUGIN-001 / ERA-001 / SAVE-001

## 本地复现

从仓库根执行 `bun test tests/era.test.ts`；查看登记用 `bun run simulate --preset anchored --lock`。下面是可直接由 Bun 执行的 TypeScript（在仓库根解析导入），使用内存库；持久化请明确指定独占的 SQLite 路径，已有库改用 `Archive.recover(db)`，不再 create。

```ts
import {Archive,SQLiteStore,review} from './simulator/archive.ts';
import {loadRuleset,parsePluginJson} from './simulator/loader.ts';
import {compileRuleset} from './engine/plugin-host/compiler.ts';
import {digest} from './simulator/cli.ts';
const db=new SQLiteStore(':memory:');
try {
  const rules=await loadRuleset(process.cwd(),'anchored',digest);
  const raw=parsePluginJson(await Bun.file('scenarios/court.json').text());
  const a=Archive.create(db,raw,rules,['local']);
  for(let n=0;n<60;n++)a.commit(a.head); // 12 × (4 W6 + 1 C6)
  const packs=rules.packs.filter(p=>p.manifest.id!=='field-journal');
  const next=compileRuleset(packs,{id:'local',plugins:packs.map(p=>p.manifest.id),bindings:rules.bindings},digest);
  const plan={freeze:['field-journal'],troops:{spear:'spear',cavalry:'cavalry'}} as const;
  const parent=a.head, migration={...plan,freeze:[...plan.freeze]};
  const {proposalHash,bundleHash}=a.propose(parent,next,migration);
  a.transition(parent,next,migration,[{peerId:'local',proposalHash,bundleHash}]);
  a.commit(a.head);
  console.log(review(db,60).state.weekIndex,Archive.recover(db).eraId); // 48 1
} finally {db.close();}
```

## 版本与边界

- `anchored` 显式选择 `era-anchor`。宿主只认可与 Schema 常量完全一致的清单及 clock.json，登记 CLOCK-001 固定实现 kernel.d4.5；无可执行入口、无额外权限、不可替换内核、降级或卸载。旧预设不隐式加入，未选 L3 时沿用原宿主锁形状。
- Genesis 固定规范脚本（含 domains、种子、档位）、内核版本、已选规范包及派生锁、完整初态和结算节点。候选重新编译、逐项比较、复验创世约束。只用归档内容重演，不重新扫描目录。新包锁和训练门槛进入 bundleHash；父帧、迁移、快照、结果和参与方进入 proposalHash。节点必须逐一确认二者；这是宿主已鉴别的就绪记录，不含网络身份认证、签名或共识。
- 仅 C6 后下一 M0 前、距创世或上次切换至少 48 周可换。热换只允许不影响行为的说明、元数据或满足依赖的版本差异；比较全部模块数据、加载顺序、绑定和登记点含 ownerVersion，不信任自报等价。热换留记录但不加 eraId。其余受支持变更先封印、保存完整前后状态、旧字段及迁移，原子切换；旧帧不改，绝对周和案件沿用。新规则不改历史内核提交，外层帧链绑定每次切换和提交。
- L2 仅支持按插件 ID 整组 freeze：声明不变保留，移除或改变计数定义必须列出原所有者；新字段从零起，Legacy 仅在历史切换帧中读取。无衰减、清算、任意字段脚本或通用科技树。可选 `training:{id:'drill',version:'1.0.0',sites:{C:{technology:true,region:true}}}` 必须完整覆盖已有训练场，只改科技和地域开关，即使 ID 不变也须封印。无建造、换主或修复。封印时 troops 须覆盖存量军籍和各批次兵种，只接受同型映射；训练迁移还要求每支部队有军籍。热换使用 `{freeze:[],troops:{}}`。

## 提交与故障

- 适配器 ArchiveStore 为单世界同步接口。SQLiteStore 使用 Bun 内置 SQLite，事务内同时 CAS 父帧和待办；结算帧原子保存输入、掷点、事件、顶层差量、状态摘要、周引用并更新头、清待办。只在写成功后发布。head 是外层帧摘要，不是 commitHash。调用方防止同库被非适配器改写；摘要校验不等于防恶意重写整链。
- 每次 `commit(parent, orders?)` 至下一个 W6 或 C6；追加仅限未打开的 M0/W0，当周调用内核 enqueue，跨版本只取新规范脚本，不改创世或现态。先写锁定输入，封账前另存过程事件。C5 是离线封闭窗口，重试用相同输入确定性重建并逐项比较含 offerId 的过程前缀，不另收答、重开窗口或重复入账。没有在线候选发送接口。首次锁写也失败且存储持续不可用时只能在进程内保留，此时未执行任何阶段。
- 故障查看 `failure`，排障后 `retry(parent)`；中断后 `Archive.recover(db)` 逐笔重演验证，待办存在则仍冻结，只重试原输入。保存后未收到回执调用 `resend(parent)`，不再推进。切换写异常或并发冲突应重新 recover 检查实际头，不盲目重提。无同版本实现或重演不符拒绝恢复；用 `new SQLiteStore(path,true)` 配合 `review(db,帧号)` 按快照与差量只读回看（0 为创世，省略为最新），不是重新模拟。需兼容读取格式及完整帧链；不承诺旧二进制或单版本 CLI save 格式互通。
- 仅 project / projectEvents 是席位裁剪入口；数据库、review、committed、commits、故障详情和审批均限权威端。G19 用测试期 life 自动阶段故障注入覆盖第四周 W5（不是 W4），断言保留 3 周；C6 写失败保留 4 周 0 月，并另测季末锁答。G22 对缺骑兵、漏 freeze、缺审批逐一拒绝，迁移后实际训练并验证追查 23→24 周；对照连续运行比较热换后提交和归档重演。
