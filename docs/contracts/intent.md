# 意图契约 · v2 §3、§9、§11–12

### INTENT-001 【修正】校验与预留
- 阶段：M4、W0、W4 或 C5b，按 worldId、seatId、intentId 幂等。C5b 只受理下述私有答复，独立按 `(offerId, seatId)` 限一份锁答。
- 输入：`canApply(viewRevision: Int, authoritySnapshot: AuthoritySnapshot, intent: Intent, reservations: Reservation[]) -> Accepted | Rejected`；Intent 含 intentId、seatId、actorId、targetIds、kind、phase、sequence、payload、expectedRevision。
- 前置：视图版本有效、席位绑定正确、阶段开放、目标在授权范围、额度足够、审批齐全。条约允许违约的动作必须标记责任，不可一律当非法。
- 执行：依次校验 scope、quota、approval、条约与物理条件；共用资源按君主诏令、评定决议、职位、特许、资历功绩排序，同级用 seatId、sequence、intentId。月令权限先取最近快照与当前可执行域交集；周费待办在首 W0 发点后、普通周令前复核扣费。W4 按 CLOCK-001 同一 sideWave 跨场统一收齐才排序，不得跨方次预占。BatchIntent 展开后逐项计费，整批预检成功才预留。周令不能推翻已承诺公开目标，被动遭遇规避例外。战术意图执行次序仍服从战斗册。
- 输出：权力或物资预留与可投影的收据；执行成功将预留转实扣。可见状态依次为已下令、在途（如有）、已入账；拒绝只返回授权原因。
- 异常：相同 ID 同内容返回原收据、不同内容拒绝 ID_CONFLICT。无效批次零扣；投入执行前取消释放预留；已完成出发、调查等动作不因结果失败退款；不能执行的后续步骤释放其未用预留。隐藏目标存在与否不得影响公开错误文案。
- 验收：余 1 次周操作、同批 2 条各需 1 → 整批拒绝、余 1；余 2 时重交同批两次 → 只扣 2。

**在野 W0。** 夺空城令不预留城权，不用共享资源排序挑占城者；W1 实到接触、WAR-007 仲裁。自立申请须匹配本席人物、目标城、上次 C1 已保留且未中断的暂控起始周及 LIFE-010 资格；不得提交自造势力 ID。仅受理成功扣 1 WAL，C1 核准不再扣。

**C5b 专用答复。** `kind=choosePath`，`seatId` 与 `actorId` 分别绑定 C5a 本席和人物，`payload={offerId,cardId,optionId}`，`expectedRevision` 对应原候选版本。仅接受本人独立答复，不许批量、跨窗、代理抢答或附带付费动作；四池零预留零扣。先鉴权，再查本席原收据，同号同内容即便已闭窗也复回原收据；同号改内容报 `ID_CONFLICT`。新号须在 NET-001 截止前且未锁，逐项验原候选和合法选项，首个合法答案原子锁定、不可撤销。无效不占锁；越席、伪造、迟到或改选一律 `invalidChoice`，不返回他席窗口状态。

验收：余 0，意图 1 选候选外 `x` 被拒，同号改 `b` 冲突，新号 2 截止前选合法 `b` 即锁；重送 2 返回原锁答，改用 3 选 `a` 被拒，余额仍 0。
