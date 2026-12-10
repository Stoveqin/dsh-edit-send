# dsh-edit-send

[![version](https://img.shields.io/github/v/tag/Stoveqin/dsh-edit-send?sort=semver&label=version&color=blue)](https://github.com/Stoveqin/dsh-edit-send/tags)
[![release](https://img.shields.io/github/v/release/Stoveqin/dsh-edit-send?label=release)](https://github.com/Stoveqin/dsh-edit-send/releases)
[![commits](https://img.shields.io/github/last-commit/Stoveqin/dsh-edit-send)](https://github.com/Stoveqin/dsh-edit-send/commits/main)

[English](#english) | 中文

**删除已发送的问答**（DeepSeek Harness / DSH 插件）。

每一轮完成的回答下方有一个「**删除此问答**」按钮：
**点击 → 二次确认 → 这一轮的提问和回答一起从模型历史中移除**，屏幕上的这一轮对话（包括右侧轮次导航里对应的圆点）同步隐藏。其他问答完全不受影响。

## 安装

**Plugins 页 → Add plugin**，填入本地目录或：

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

或在 DSH 会话里对智能体说「安装插件 git+https://github.com/Stoveqin/dsh-edit-send.git」。

## 三种用法

1. **界面**：回答下方点「删除此问答」→「确认删除」。
2. **斜杠命令**：`/deluser #<轮次>`（输入框里直接输入，例如 `/deluser #2`）。
3. **智能体工具** `delete_message`（参数 `turn` 或 `messageId`）。

## 行为说明

- 删除只移除目标问答：从这一轮开始、到下一轮提问之前的全部内容（提问、回答、中间的工具结果）一起从模型历史消失；其他问答不动。
- 模型历史里**不会留下空消息**：插件用一个空的 `system/message` 表面替换记录这次删除，它不产生任何 LLM 消息；系统提示词不受影响。
- 屏幕同步：这一轮的对话行由插件自己的样式表隐藏，**不改动 DSH 的 React DOM**，也不会用 MutationObserver 反复改写页面；右侧轮次导航中对应圆点同样隐藏。输入框始终可用。
- 屏幕隐藏状态按会话保存在浏览器本地存储；模型历史本身就是持久的，重新打开 DSH 后删除效果保持。
- 原始日志完整保留（只追加），可用 `session_event_*` 工具找回。
- 正在回答时不能删除（会提示等回答结束）。
- 点击「确认删除」后按钮会变成「删除中…」；失败时旁边直接显示原因，浏览器控制台也会输出 `[dsh-edit-send]` 开头的诊断信息。鼠标悬停按钮可看到当前客户端版本（如 `dsh-edit-send 1.3.0`），用来确认页面已加载新版。

## 版本

本仓库用 **Git tag + GitHub Release** 标记版本，当前最新为 **v1.3.0**。

| 版本 | 说明 |
|---|---|
| `v1.3.0` | 修复「确认删除」无反应（组件读取了作用域外的 `ctx`）；失败时不再静默，按钮显示原因、控制台输出 `[dsh-edit-send]` 诊断、按钮提示里带版本号；执行改为遥控命令 + 会话命令双通道。 |
| `v1.2.0` | 重写为受支持的机制：宿主用空 `system/message` 表面替换删除整轮，客户端只注入样式表隐藏、不改 React DOM；按钮移到回答下方的 `turnTail` 列表座位。 |
| `v1.1.0` | 删除功能首版（DOM 方案，已废弃）。 |

安装时想锁定某个版本，可以写 `git+https://github.com/Stoveqin/dsh-edit-send.git#v1.3.0`。

## 卸载

Plugins 页移除，或在会话里让智能体执行 `plugin_manager remove_bundle dsh-edit-send`。

---

## English

**Delete already-sent Q&A** in DeepSeek Harness (DSH).

Versions are marked with **Git tags + GitHub Releases**; the current one is **v1.3.0**
(see the [tags](https://github.com/Stoveqin/dsh-edit-send/tags) and
[releases](https://github.com/Stoveqin/dsh-edit-send/releases) pages). Pin one with
`git+https://github.com/Stoveqin/dsh-edit-send.git#v1.3.0`.

Every completed answer has a "**Delete this Q&A**" button below it:
**click → confirm → that turn's question and answer are removed from model history together**,
and the turn disappears on screen too (including its dot in the Turn navigation rail).
No other exchange is affected.

### Install

**Plugins page → Add plugin** with a local directory or:

```
git+https://github.com/Stoveqin/dsh-edit-send.git
```

### Three entry points

1. **UI**: click "Delete this Q&A" below an answer → "Confirm delete".
2. **Slash command**: `/deluser #<turn>` typed in the composer.
3. **`delete_message` agent tool** (`turn` or `messageId`).

### Behavior notes

- Deleting removes only the targeted turn: from its question up to the next turn, everything (question, answer, intermediate tool results) leaves model history; other exchanges stay untouched.
- Deleting removes only the targeted turn: from its question up to the next turn, everything (question, answer, intermediate tool results) leaves model history; other exchanges stay untouched.
- No empty message is left in the model history: the deletion is recorded as an empty `system/message` surface replacement, which derives no LLM message at all and leaves the system prompt intact.
- Screen sync: the turn's rows are hidden by the plugin's own stylesheet and never by mutating DSH's React DOM or by a MutationObserver rewriting the page; the matching Turn navigation rail dot is hidden too. The composer stays usable.
- The hidden state is stored per session in browser storage; model history itself is durable, so deletions survive reopening DSH.
- The original log is append-only and fully retained; recoverable via `session_event_*` tools.
- Deleting is refused while an answer is running.
- After "Confirm delete" the button reads "Deleting…", a failure prints its reason right beside the button, and the browser console carries `[dsh-edit-send]` diagnostics. Hovering the button shows the loaded client version (for example `dsh-edit-send 1.3.0`).
