# SDK 与协议

根据数据归属选择接口：客户端通过网关读取产品状态，插件通过宿主取得限定范围的能力，适配器调用方管理运行时会话。

## 网关与客户端 SDK

HTTP 请求通过 Bearer 令牌认证。选择特定助手时使用 `X-Agent-Id`。切换身份后，创建新客户端并丢弃旧同步游标。遇到身份认证或权限错误时，记录 HTTP 状态、SDK 错误码和请求 ID。

| 操作           | 请求                                                                                                | 响应内容                                                                   |
| -------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 当前身份       | `GET /v1/me`                                                                                        | 租户、账户和主体标识。                                                     |
| 目标列表       | `GET /v1/goals?limit=20`                                                                            | `items` 包含目标摘要，`nextCursor` 是可选的不透明游标。                    |
| 创建持续目标   | `POST /v1/goals`，包含 `title`、`description` 和 `rules`。                                          | 完整的 `Goal`，见[请求示例](../developers/request.md)。                    |
| 读取任务或进展 | `GET /v1/goals/{goalId}/tasks` 或 `/v1/goals/{goalId}/progress`。                                   | 分页的任务或进展记录。                                                     |
| 编辑任务       | `POST /v1/goals/{goalId}/tasks`，包含 `action: "update"`、`taskId`、`patch` 和 `expectedRevision`。 | 更新后的任务及可能的通知警告。遇到冲突时，先读取当前任务，再决定修改内容。 |
| 调用已启用插件 | `GET` 或 `POST /v1/plugins/{id}/http/{route}`。                                                     | 已注册处理函数的 JSON 结果，受宿主授权约束。                               |

订阅实时更新时，WebSocket 在第一帧认证。应用事件后再保存游标；游标过期时先读取新快照，再恢复订阅。参考 `packages/client-sdk/src/client.ts`、`chat.ts` 和 `sync.ts`。

### 整理手机通知

`GET /v1/notifications` 返回当前助手的近期通知快照。手机端的**通知 → 整理**在此快照中搜索，仅可勾选无需处理的未读结果消息。同一消息的多张卡片共用已读回执，复核时会一起列出，包括被当前筛选条件隐藏的卡片。

`markNotificationsRead(conversationId, messageIds)` 通过 `POST /v1/notifications/read` 每次提交同一会话内最多 100 个指定消息 ID。已读状态在当前用户的设备间同步，可能停止这些消息的待发提醒，不会连带标记更早的消息或处理审批。接口成功响应时也可能跳过不符合条件的 ID。应用提交前会核对快照，提交后再读取每张所选卡片的 `seen` 状态。已消失的卡片会计入未确认，仅保留仍未读且内容未变化的选择，方便手动重试。若未能核对结果，请刷新后再选择。

## 渠道事件

`Event` 描述来源事实，宿主提供身份和权限。示例中的 `body` 包含新信息，`client.detail` 标识来源文档。

```json
{
  "request_id": "release-checklist:revision-2",
  "timestamp": "2026-12-04T15:00:00Z",
  "client": {
    "os": "macos",
    "app": "example-source",
    "detail": { "document": "release-checklist" }
  },
  "body": { "change": "安装包校验值已核实。" }
}
```

可选字段 `context` 提供解释该变化的背景。渠道上下文的回执只说明事件已持久化或属于重复提交；要确认助手是否行动，还需检查执行结果。见 `packages/contracts/src/event.ts` 和同目录的 `channel.ts`。

## 扩展与运行时

清单、授权、处理函数路由和渠道检查点见[插件契约](../developers/plugin.md)。驱动选择、能力检查、会话和运行结果见 [Harness Adapter](../developers/adapter.md)。源码中各包的公开入口由其 exports 和引用的类型定义。
