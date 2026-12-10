# dsh-edit-send

[English](#english) | 中文

**删除已发送的问答**（DeepSeek Harness / DSH 插件）。

每条已发送的消息下方有一个「**删除 ▾**」按钮：**点击 → 二次确认 → 该问题和它的回答一起从模型历史中移除**（屏幕上同步隐藏，右侧导航栏的对应条目也一并清理）。其他问答完全不受影响。

## 安装

**Plugins 页 → Add plugin**，填入：

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

或在 DSH 会话里对智能体说「安装插件 git+https://github.com/Stoveqin/dsh-edit-send.git」。

要求：较新版本的 DSH（需要 `ctx.commands`、`ctx.tools.register` 与 Session 表面替换），以及 PATH 中的 pnpm。

## 三种用法

1. **界面**：点击消息下方的「删除 ▾」→「确认删除问答」。
2. **斜杠命令**：`/deluser <messageId>`。
3. **智能体工具** `delete_message`（messageId）——我和其他智能体都可在会话中直接调用。

## 行为说明

- 删除只移除目标问答：问题连同它对应的回答（含中间工具结果）从模型历史消失，直到下一条你发送的问题为止；其他问答不动。
- 屏幕同步：对话内容隐藏，右侧导航栏里该问题的条目也隐藏；输入框保留，可以继续提问。
- 屏幕修改持久化：关掉 DSH 再打开，删除效果保持（存于浏览器本地；模型历史本身就是持久的）。
- 原始日志完整保留（只追加），可用 session_event_* 工具找回。

## 卸载

Plugins 页移除，或在会话里让智能体执行 `plugin_manager remove_bundle dsh-edit-send`。

---

## English

**Delete already-sent Q&A** in DeepSeek Harness (DSH).

Every sent message has a "**Delete ▾**" button below it: **click → confirm → the question and its answer are removed from model history together** (hidden on screen too, and the matching entry in the right navigation rail disappears). No other exchange is affected.

### Install

**Plugins page → Add plugin** with:

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

or ask your DSH agent to install the plugin from that Git spec.

Requires a recent DSH (needs `ctx.commands`, `ctx.tools.register`, and session surface replacement) and pnpm on PATH.

### Three entry points

1. **UI**: click "Delete ▾" below a message → "Confirm delete Q&A".
2. **Slash command**: `/deluser <messageId>`.
3. **`delete_message` agent tool** (messageId) — callable by agents in the session.

### Behavior notes

- Deleting removes only the targeted Q&A: the question plus its answer (including intermediate tool results) disappear from model history, up to the next human-sent question; other exchanges stay untouched.
- Screen sync: the conversation content is hidden, the matching navigation-rail item is hidden too; the composer stays usable.
- Screen modifications persist: after closing and reopening DSH, the deletion stays (stored in browser local storage; the model history itself is durable).
- The original log is append-only and fully retained; recoverable via session_event_* tools.
