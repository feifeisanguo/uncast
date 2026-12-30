# 黄金用例 · v2.1

下表是面向引擎的 Given / When / Then 验收规范。独立整数复算只能核对数学预期，不代替引擎回归。每条测试使用空历史或表中明确给定的前史，默认无未声明修正。试算用例必须显式启用对应提案。

| 用例 | 给定 → 操作 | 预期 |
|---|---|---|
| G01 | 五因子都 1000、治理路线可用 → 算政令 | 1000，畅通 |
| G02 | 顺序 920/900/1000/900/1000 | 745，折损；不能先把中间因子逐个取整 |
| G03 | 算子注入 700/600/350/300/550（非自然可达）或无路 | 前者夹至 250；后者直接隔绝、自治 |
| G04 | 档位算子注入，非正常生成；仅执行因子分别 399、400、649、650、849、850，其他 1000 | 隔绝、迟滞、迟滞、折损、折损、畅通 |
| G05 | 周 3 出发、路程 2；途中撤销唯一通行权 | 周 5 不到任；无可用 ETA，不改太守席 |
| G06 | 四周风险 6/3/1/0，无额外项 | 月增 3，真空 3 周；四周各 6 且全程赴任 → 增 3 |
| G07 | 月产 103，四周分配后封账 | 25/25/25/28；全月共 103 而非 206 |
| G08 | 常规骑兵 75、弩兵 25，平原 | 预算 6，消耗 1，走 6 格；少量兵器遇不可进山地 → 全队禁入 |
| G09 | 训练/战历为 20/3、50/2、95/0、95/3，无设施 | 老兵、老兵、老兵、精锐；每个输入恰有一档 |
| G10 | WAL 上限 2、余额 0、高级模板 1，3 队分处 2 场且断线 | 新增高级模板失败；3 队均有合法兜底，不扣费 |
| G11 | 余 1 点，批内两操作各需 1 | 拒绝且余 1；余 2 重复提交同一批 → 只扣 2 |
| G12 | 周 2 甲失城、周 4 收复 | 周 3 后勤按乙；C1 法理仍甲；无重复易主功绩 |
| G13 | 同城同周内应、劝降都成功 | 仅内应开城一次；W6 一条军管变更 |
| G14 | 100 常规守军、有效围困、已扣断粮 6、逃兵 40‰ | 逃 4 余 96，W5 不再扣这 6 点 |
| G15 | 受害者看见损失，归因未明 | 无主谋字段、无公开定向扣分、不能指定任意对象作疑似 |
| G16 | 同责任在 W5 已确证且获准公示，重复提交两份证据 | C3 只结一次；仅私人确证不公开扣分，若 C4 才获准公示，本月 C3 不重跑，下月结一次 |
| G17 | 声名 50，初始寻访并有识人特技 | 初始半宽 15，收敛后 6；第 8 周寻访 → 第 12 周才可再访 |
| G18 | 低随机暗查同周同账三页 C/A/B | 取 ABC 六轮再 AB；20 次读取、3 份原件、零次掷点 |
| G19 | 第 4 周插件异常；另测 C6 异常 | 分别保留 3 条、4 条周提交；均不公开失败候选 |
| G20 | 同规则同种子，交换两个战场求值完成顺序 | 事件序列、周摘要、月摘要逐一相同 |
| G21 | 先按手动再按自动输入相同战斗指令 | 战场差量相同；操作费按来源分别计 |
| G22 | 变更地域或科技包，迁移表缺存量兵种 | 禁止切换，旧纪元可读，追查窗口不重置 |
| G23 | 人物死亡、无合法继承人、仍有真人 | 人物结局与玩家会话分离；提供合法候选或等待路径，不直接删除玩家 |
| G24 | 未获科技但有完好船坞；再补科技 | 先拒绝编制；满足其余条件后通过，仍按物资账扣费 |
| G25 | 试算渡口在第二、三、四周改道、封闭、恢复 | 依次 4 周、无路、2 周；重新开路不生成补给 |
| G26 | 独立两笔金钱 10、20 从城库转私库，退回 5，无他项 | 城库净 −25、私库净 +25、总金不变；相关案底不能因返还消失 |

## Draft 2 新增向量

在项目根目录运行 `node tools/trial/d2-closure.mjs`。以下为规则级向量，部分仅验证关键算子；不冒充引擎端到端测试。

| 用例 | 输入 | 预期 |
|---|---|---|
| G27 | z 属军团 A，a 属 B，两队各需 1，仅有 1 粮 | a 获 1，z 欠 1；军团汇总不再扣 |
| G28 | 伪卷首 W0 预算 3，重复提交同一合法申请 | 仅布置一次、余 2，三费批次拒绝；复验失权不扣 |
| G29 | 50500 居民，300 兵，预留 55 人、10 金、1 信 | W0 成功 50445/355；锁定失败 50500/300，撤锁不扣 |
| G30 | 同席余 1，X 序 2 先手、Y 序 1 后手；再交换为同方次 | 前者 X 手动，后者 Y 手动，另队免费维持 |
| G31 | 原手动农 50 换主无有效授权 | 月粮 400，首周 100，不接受双方越权改令 |
| G32 | 实存 150，锁 138 | 续锁 12 成功，再锁 1 拒；释放 12 后核销首单余 12 |
| G33 | 私人确证仅更换暗中主体及原件号 | 旁观公开功绩别名、损失、信义相同；公示后同责只罚一次 |
| G34 | 纯围困 100 常规兵、士气 6、欠付、40‰ | 逃 4，溃走 96，可战 0；无新战斗、无自动接管 |
| G35 | 100 人同源拆为 10×10，全部缺粮有效围困 | 总需 3、逃 4；若按 20×5 攻同一未封顶目标，则中性总损 10 |
| G36 | 100 兵初粮 9，第三周围困，耗 30/千人，初士气 70 | 库存用尽不扣第三周士气，第四周首次欠付扣至 64 |

## Draft 3 新增向量

`node tools/trial/d3-closure.mjs` 与 `node tools/trial/d3-army.mjs` 分别验证时序/类型和军籍；G40 的 3b2 仍由 `node tools/trial/d2-closure.mjs` 验证。

| 用例 | 输入 | 预期 |
|---|---|---|
| G37 | 同一在野者 100 私兵暂控，第一次 C1 保留，下一 W0 重送申请，后续 C1 核准 | 只扣 1、只建一次、再下周换席。失控再得不可沿用旧申请 |
| G38 | 同种两批各 10 人各 1 战，普通损失 1 人，a 受伤 | 19 在列人次 28，伤员 2 人次，不误升老兵 |
| G39 | 100 人溃走，同场合法追损 11 | 溃 89、死 3、伤 6、俘 2；W5 直接退场无追击 |
| G40 | 终局前功绩 45、已守城，3b 首次查实识破细作 | 3b2 后 53，重放不增，待审 45 |
| G41 | 政治民心治安均 100、倾心清明 80、四关隘 | 子项 1080，最终 864；过早夹限会误算 800 |
| G42 | 三候选、预设 c，无效后本席选 b 再改 a，C6 首次失败 | 重试只落 b 一次；同刻截止优先；挂起无抽牌 |
| G43 | 在内存删 GOV-002 的 C3、删除参数类型或留空联合类型末项 | 校验拒绝；合法 Train 或 Rest 联合通过 |
| G44 | 原 60 人士气 20，增 40 名首征士气 50，拆编再合 | 加权后 32，不靠换号重置；再征保留原履历 |

攻防、平民与军人转化、议题表决等提案使用所属分册七字段末行的局部向量，避免另抄参数造成漂移。首轮引擎接入必须从独立推算登记预期，不得把待测实现的首次输出直接封为正确答案。

## 可执行附录 · 规格自检

从项目根目录用 Bun 执行下方代码块。它直接扫描本目录集的 Markdown，检查七字段、编号、显式链接和规则号引用，另用整数参考式复核部分算例。不会调用游戏或生成文件。PowerShell 复跑命令：

```powershell
$doc = Get-Content docs/validation/golden-cases.md -Raw -Encoding utf8
bun -e ([regex]::Match($doc,'(?s)```js\r?\n(.*?)\r?\n```').Groups[1].Value)
```

```js
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const ids = new Set(), status = {}, refs = new Set(); let links=0, files=0, checks=0;
const fields=['阶段','输入','前置','执行','输出','异常','验收'];
function scan(dir) {
  for (const f of fs.readdirSync(dir,{withFileTypes:true})) {
    const file=path.join(dir,f.name);
    if(f.isDirectory()){ if(f.name!=='archive') scan(file); continue; }
    if(!file.endsWith('.md')) continue;
    files++;
    const text=fs.readFileSync(file,'utf8').replace(/^```[^\r\n]*\r?\n[\s\S]*?^```[ \t]*\r?$/gm,'');
    assert(!text.includes('\uFFFD'),file);
    for(const m of text.matchAll(/\]\(([^)#]+\.md)(?:#[^)]*)?\)/g)) {
      assert(fs.existsSync(path.resolve(dir,m[1])),file+': '+m[1]); links++;
    }
    for(const m of text.matchAll(/\b([A-Z]{2,}-\d{3})\b/g)) refs.add(m[1]);
    for(const part of text.split(/^### /m).slice(1)) {
      const m=part.match(/^([A-Z]+-\d{3}) 【(沿用|修正|提案|待定)】[^\n]+/);
      assert(m,file+': '+part.split('\n')[0]); assert(!ids.has(m[1]),m[1]); ids.add(m[1]);
      status[m[2]]=(status[m[2]]||0)+1;
      const actual=[...part.matchAll(/^- (阶段|输入|前置|执行|输出|异常|验收)：\S.*$/gm)].map(r=>r[1]);
      assert.deepEqual(actual,fields,m[1]);
    }
  }
}
scan('docs');
for(const ref of refs) assert(ids.has(ref),'unresolved '+ref);
const eq=(x,y)=>{assert.deepEqual(x,y);checks++};
const roundDiv=(n,d)=>{assert(d>0n);return n<0n ? -roundDiv(-n,d) : (2n*n+d)/(2n*d)};
const eff=(f,route=true)=>{const raw=roundDiv(f.map(BigInt).reduce((a,b)=>a*b),1000n**4n);return !route||raw<250n?250n:raw>1000n?1000n:raw};
eq(roundDiv(-5n,2n),-3n);eq(eff([1000,1000,1000,1000,1000]),1000n);
eq(eff([920,900,1000,900,1000]),745n);eq(eff([700,600,350,300,550]),250n);
eq(eff([1000,1000,1000,1000,1000],false),250n);
eq([399,400,649,650,849,850].map(x=>{const v=eff([1000,1000,1000,x,1000]);return v>=850n?3:v>=650n?2:v>=400n?1:0}),[0,1,1,2,2,3]);
eq((2n*(6n+3n+1n)+7n)/8n,3n);eq((4n*6n+7n)/8n,3n);
const quarter=103n/4n;eq([quarter,quarter,quarter,103n-3n*quarter],[25n,25n,25n,28n]);
const move=(c,r)=>(c*(100n*r>40n*(c+r)?11n:14n)*1000n+r*8n*1000n)/(2n*(c+r)*1000n);
eq(move(75n,25n),6n);eq(move(50n,50n),4n);eq(move(50n,50n)/3n,1n);
const grade=(t,b,elite=false)=>elite||(t>=90&&b>=3)?'精锐':t>=70||b>=2?'老兵':t>=40?'常规':'新兵';
eq([[20,3],[50,2],[95,0],[95,3],[39,1],[0,0,true]].map(a=>grade(...a)),['老兵','老兵','老兵','精锐','新兵','精锐']);
eq(roundDiv(15n*720n*600n,1000000n),6n);eq(roundDiv(100n*40n,1000n),4n);
const weights=[50n*(70n*120n+30n*100n)/100n,50n*(70n*100n+30n*120n)/100n];
eq(weights,[5700n,5300n]);const loss=roundDiv(100n*1000n*(weights[0]+weights[1]),1000n**2n*100n);eq(loss,11n);
function split(total,ws){const sum=ws.reduce((a,b)=>a+b),out=ws.map(w=>total*w/sum);let left=total-out.reduce((a,b)=>a+b);
 for(const i of ws.map((_,i)=>i).sort((i,j)=>Number((total*ws[j]%sum)-(total*ws[i]%sum))||i-j)){if(!left)break;out[i]++;left--}return out}
eq(split(loss,weights),[6n,5n]);eq(split(loss,[300n,700n,0n]),[3n,8n,0n]);eq(split(loss,[300n,500n,200n]),[3n,6n,2n]);
eq(29n/10n+1n,3n);eq(roundDiv(100n*1200n*1100n*1200n,1000n**3n),158n);
eq(roundDiv(100n*100n*158n,1000n*120n),13n);eq(roundDiv(6n*1300n*1200n,1000000n),9n);
console.log({files,links,rules:ids.size,status,checks});
```
