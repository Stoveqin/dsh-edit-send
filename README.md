# dsh-edit-send

[English](#english) | 中文

**编辑或删除已发送的用户消息**（DeepSeek Harness / DSH 插件）。

每条已发送的消息**气泡内**有一行「编辑 ▾」，**点击后展开「编辑 / 删除」选项**：编辑时文本框直接替换问题原文（原地编辑），保存后原气泡更新为新内容并自动重新发起回答；删除需二次确认，会把**问题和回答一起**从模型历史中移除。

编辑与删除都通过 Session 表面替换改写**模型可见的历史**：编辑后模型基于修正后的内容重新回答；删除后该问答对从模型历史中消失。原始事件完整保留在只追加日志中。

## 安装

**Plugins 页 → Add plugin**，填入：

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

或在 DSH 会话里对智能体说「安装插件 git+https://github.com/Stoveqin/dsh-edit-send.git」。

要求：较新版本的 DSH（需要 `ctx.commands`、`ctx.tools.register` 与 Session 表面替换），以及 PATH 中的 pnpm。

## 三种用法

1. **界面**：在消息气泡内点击「编辑 ▾」→ 选择「编辑」（改完保存即重新回答）或「删除」（二次确认后连同回答一起删）。
2. **斜杠命令**：`/edituser <messageId> <base64文本>` 编辑并重新回答；`/deluser <messageId>` 连同回答一起删除。
3. **智能体工具** `edit_message`：`action: "edit"` + `text` 改写并重新回答；`action: "delete"` 把问题和回答一起从模型历史删除。

## 行为说明

- 删除会把「问题 + 之后的整条回答（含中间工具结果）」从模型历史中移除，直到下一条你发送的问题为止。
- 编辑保存后，问题连同其下方**所有**问答被一起覆盖（之后的内容全部清掉）：屏幕上问题文字直接变成新内容、下方旧对话全部消失，模型随即基于修正后的问题重新回答；重新回答以上下文行形式提交，不会另起一条用户消息，且这条新回答在重启后依然可见。
- 删除确认后，屏幕上问题与回答一起隐藏（模型历史同步移除），输入框不受影响。
- 屏幕修改会保存在浏览器本地：关掉 DSH 再打开，修改后的界面会自动恢复（模型历史本身就是持久化的）。
- Chat 界面按原始日志渲染：被删内容在屏幕上仍可见（问题行带「已删除」占位条），即「对模型隐藏」而非「对眼睛隐藏」。
- 编辑过的消息可再次编辑；原始日志可用 session_event_* 工具找回。
- 删除**整个会话**（对话文件本身）不属于本插件范围：本 profile 已安装 `dsh-session-trash`（回收站，3 天可恢复）处理整会话删除。

## 卸载

Plugins 页移除，或在会话里让智能体执行 `plugin_manager remove_bundle dsh-edit-send`。

---

## English

**Edit or delete already-sent user messages** in DeepSeek Harness (DSH).

Beside every sent message there is an "Edit ▾" row inside the message bubble; **clicking it reveals Edit / Delete options**: editing rewrites the text and automatically submits a new turn so the model answers again; deleting asks for a second click and removes the **question and its answer together** from model history.

Edits and deletions rewrite the **model-visible history** through Session surface replacement; the original events stay in the append-only log.

### Install

**Plugins page → Add plugin** with:

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

or ask your DSH agent to install the plugin from that Git spec.

Requires a recent DSH (needs `ctx.commands`, `ctx.tools.register`, and session surface replacement) and pnpm on PATH.

### Three entry points

1. **UI**: click "Edit ▾" inside a message bubble → choose Edit (save to re-answer) or Delete (confirm to remove the Q&A together).
2. **Slash commands**: `/edituser <messageId> <base64 text>` edits and re-answers; `/deluser <messageId>` deletes the question together with its answer.
3. **`edit_message` agent tool**: `action: "edit"` + `text` rewrites and re-answers; `action: "delete"` removes the question and the answer together.

### Behavior notes

- Deleting removes the question plus the whole reply chain (including intermediate tool results) from model history, up to the next human-sent question.
- After saving an edit, the question together with **every exchange below it** is overwritten in place: on screen the question text becomes the new content and everything below disappears, then the model re-answers the corrected question as an injected context row (no new user bubble); that new answer stays visible across restarts.
- After confirming a delete, the question and the answer disappear from the screen too (the model history is cleaned by the Host); the composer stays usable.
- Screen modifications persist in browser local storage: after closing and reopening DSH, the modified view is restored automatically (the model history itself is durable).
- Chat renders the raw log, so deleted content stays visible on screen (with a deleted placeholder) — this hides it from the model, not from the eye.
- Edited messages can be edited again; originals remain recoverable via session_event_* tools.
- Deleting an **entire session** (the session file itself) is out of scope for this plugin; the `dsh-session-trash` plugin (recycle bin, 3-day restore) handles whole-session deletion.
