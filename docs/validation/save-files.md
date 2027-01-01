# 本机单机存档 · campaign.1

历史长局和原版短局都在本机单机界面导出 JSON。文件是完整的私人备份，含世界种子、各方状态、提交和房间日志，勿公开分享。不是普通席位投影，不含浏览器凭据、房间码或未提交的界面草稿。服务重启后从大厅导入；只有已下载的进度可找回。服务不保存文件，浏览器不把内容写入 localStorage。

## 独立接口 Schema

同源 `POST /api/campaign/save`，仅本机监听，`application/json`，响应 `no-store`。不扩展原 `POST /api/campaign` 的 v2 请求。下面为新路由的 JSON Schema（2020-12）；archive 内部沿用 `Room.checkpoint()` 的 room.2 与其锁定的内核版本，须经对应版本读取器和完整重演验证。

```json
{
  "$schema":"https://json-schema.org/draft/2020-12/schema",
  "$defs":{
    "code":{"type":"string","pattern":"^[A-F0-9]{32}$"},
    "pick":{"type":"object","additionalProperties":false,"required":["id"],"properties":{"id":{"type":"string","pattern":"^p[0-9]+$"},"amount":{"type":"integer","minimum":0,"maximum":9007199254740991}}},
    "turn":{"type":"object","additionalProperties":false,"required":["window","orders"],"properties":{"window":{"type":"string","maxLength":128},"orders":{"type":"array","maxItems":32,"items":{"$ref":"#/$defs/pick"}}}},
    "file":{"type":"object","additionalProperties":false,"required":["version","historical","seat","name","archive","turns","checksum"],"properties":{
      "version":{"const":"campaign.1"},"historical":{"type":"boolean"},"seat":{"type":"string","maxLength":128},"name":{"type":"string","minLength":1,"maxLength":20},
      "archive":{"type":"object","additionalProperties":false,"required":["version","world","journal","checksum"],"properties":{"version":{"const":"room.2"},"world":{"type":"object"},"journal":{"type":"object"},"checksum":{"type":"string","pattern":"^[a-f0-9]{64}$"}}},
      "turns":{"type":"array","items":{"$ref":"#/$defs/turn"}},"checksum":{"type":"string","pattern":"^[a-f0-9]{64}$"}
    }}
  },
  "oneOf":[
    {"type":"object","additionalProperties":false,"required":["op","code","window"],"properties":{"op":{"const":"export"},"code":{"$ref":"#/$defs/code"},"window":{"type":"string","maxLength":128}}},
    {"type":"object","additionalProperties":false,"required":["op","replace","file"],"properties":{"op":{"const":"import"},"replace":{"oneOf":[{"type":"null"},{"$ref":"#/$defs/code"}]},"file":{"$ref":"#/$defs/file"}}}
  ]
}
```

导出要求当前 Cookie 绑定的单机房间、房间码和已确认窗口一致，返回 `file` 下载。导入时 `replace` 是用户确认替换的本浏览器当前单机码，无绑定用 null；不是要加入或恢复的房间码。成功返回正常 `{table}` 和新 Cookie，旧凭据失效。失败只返回 `{error}`，不发布候选、不换绑。拒绝未知字段、重复键、非法整数、错误版本或规则锁、多人和伪造席位。

下载文件上限 64 MiB；仅导入请求预留文件大小加 4 KiB 封套，导出和其他接口仍限 4 KiB。文件名如 `uncast-historical-campaign.1-w11.json`。长局的日志会随提交增长，到达上限会明确拒绝导出，不截断日志。导入同步重演，期间本机服务的其他请求可能等待。

## 恢复边界

SAVE-001、NET-001、VIEW-001、LIFE-003：外层和 room.2 的 checksum 分别为除本层 checksum 之外规范数据的 SHA-256。校验和不是签名；不证明文件作者。只接受从本机当前剧本、唯一真人席和已确认选择，经同一 Game.lock 与 Room 收单器可达的完整检查点。命途窗口保留原组，不导入客户端自报权限或展示缓存。恢复使用 Room.restore，按原时点重建历史；不提供换包迁移或联机接管。

单机 M2 立即自揭示，以版本、席位、窗口生成可重演的 nonce；不保存封存缓存。联机继续使用随机 nonce。turns 只记录已锁定的原窗口与选择（含空过）；已确认但尚未发布的月令仍由 Room 日志持有，C5 只保留原候选，不把试算结论当作已封账结果。

## 验收

运行 `bun test tests/save-file.test.ts`。两种模式分别在 C5.11 的第 14 笔提交后导出，重载规则及独立 Bun 子进程续玩，确认同一答案产生相同第 15 笔提交与日志。HTTP 覆盖绑定轮换、8 MiB 以上导入、越席、联机、LAN、规则锁、未知字段、改写后重算校验和、失败前后原档逐字比较。手工检查：在本机单机界面导出，重启服务后从大厅导入；切换文件时取消确认应保留当前局面和草稿。
