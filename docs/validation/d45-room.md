# d4.5 · Bun 回环房间验证

[多人 NET-001](../contracts/multiplayer.md) · [保存 SAVE-001](../contracts/persistence.md) · [投影 VIEW-001](../contracts/projection.md) · [AI-001–005](../rules/10-ai.md) · [时序 CLOCK-001](../contracts/settlement.md) · [输入 Schema](../../protocol/schema/room.schema.json) · [测试](../../tests/room.test.ts)

## 入口

仓库根目录运行 `bun test tests/room.test.ts`。集成测试只使用内存和短时 IPv4 回环，不安装依赖、不写档。直接启动 `bun simulator/room.ts 5000` 前，宿主须在子进程环境 `UNCAST_ROOM_SESSIONS` 注入 JSON 对象，键为 `commander` 与 `observer`，值为各自独立的随机 Base64URL 令牌（32–128 字符，不带填充）。不得将令牌放进代码、文件、参数、URL 或日志。缺失、重复或多余绑定拒绝启动。参数是运行毫秒数（100–60000），不是监听端口；只打印临时端口，时间到即关闭。导入模块不监听。

仅接受 `POST http://127.0.0.1:<port>/room`，精确 Host、无 Origin、Bearer 授权和有明确长度的 UTF-8 JSON，最多 16384 字节。读请求为 `{"op":"view","after":0}`，客户端不选席；写请求带本席唯一 `id` 和当前 `windowId`。只读本席已提交投影及获准过程信息，绝不返回世界档。宿主直接调用 `Room.receive` 时首参必须来自可信会话映射，不可取自正文。

## 范围

仅本机短时验证，非公网、局域网、主机迁移或持久化服务。内存 `checkpoint` / `close` 结果只交给宿主，`Room.restore` 需同一规则集与可信归档。d4.7 已升级为 `room.2`，拒绝 `room.1`。战术手动令只在 W4 实际方次内计费；季末只在第四周 W6 发布后开放独立答窗，锁答不改写周摘要。房间档独立于内核档，旧版或校验不符拒读；校验和不能证明来源。凭据不在归档内，恢复后需重新绑定。
