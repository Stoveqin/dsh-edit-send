# dsh-edit-send

[English](#english) | 中文

**编辑或删除已发送的用户消息**（DeepSeek Harness / DSH 插件）。

每条已发送的用户消息下方会出现「编辑 / 删除」操作行：编辑可改写内容，删除需二次确认；删除后显示置灰占位条。编辑与删除都通过 Session 表面替换改写**模型可见的历史**，后续轮次中模型看到的就是修正后的对话；原始事件完整保留在只追加日志中。

## 安装

**Plugins 页 → Add plugin**，填入：

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

或在 DSH 会话里对智能体说「安装插件 git+https://github.com/Stoveqin/dsh-edit-send.git」。

要求：较新版本的 DSH（需要 `ctx.commands`、`ctx.tools.register` 与 Session 表面替换），以及 PATH 中的 pnpm。

## 三种用法

1. **界面按钮**：每条已发送消息旁的「编辑」「删除」。
2. **斜杠命令**：`/edituser <messageId> <base64文本>` 编辑；`/deluser <messageId> withReply` 连同之后的 AI 回答一起从模型历史删除。
3. **智能体工具** `edit_message`：`action: "edit"` + `text` 改写，`action: "delete"` + `includeReply: true` 连同回答删除。

## 行为说明

- 删除（`withReply`）会把「问题 + 之后的整条回答（含中间工具结果）」从模型历史中移除，直到下一条你发送的问题为止。
- Chat 界面按原始日志渲染：被删内容在屏幕上仍可见（问题行带「已删除」占位条），即「对模型隐藏」而非「对眼睛隐藏」。
- 编辑过的消息可再次编辑；原始日志可用 session_event_* 工具找回。

## 卸载

Plugins 页移除，或在会话里让智能体执行 `plugin_manager remove_bundle dsh-edit-send`。

---

## English

**Edit or delete already-sent user messages** in DeepSeek Harness (DSH).

Every sent user message gets an Edit / Delete actions row: editing rewrites the text, deleting asks for a second click; deleted messages show a gray placeholder. Edits and deletions rewrite the **model-visible history** through Session surface replacement, so later turns see the corrected conversation; the original events stay in the append-only log.

### Install

**Plugins page → Add plugin** with:

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

or ask your DSH agent to install the plugin from that Git spec.

Requires a recent DSH (needs `ctx.commands`, `ctx.tools.register`, and session surface replacement) and pnpm on PATH.

### Three entry points

1. **UI buttons** beside each sent message.
2. **Slash commands**: `/edituser <messageId> <base64 text>`; `/deluser <messageId> withReply` also removes the AI answer from model history.
3. **`edit_message` agent tool**: `action: "edit"` + `text`, or `action: "delete"` + `includeReply: true`.

### Behavior notes

- Deleting with reply removes the question plus the whole reply chain (including intermediate tool results) from model history, up to the next human-sent question.
- Chat renders the raw log, so deleted content stays visible on screen (with a deleted placeholder) — this hides it from the model, not from the eye.
- Edited messages can be edited again; originals remain recoverable via session_event_* tools.
