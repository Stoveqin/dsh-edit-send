/**
 * Client half of the dsh-edit-send bundle.
 *
 * A "删除" button is rendered inside every sent user message bubble through
 * Chat's own `conversation.chat.user.before` chain seat. Clicking it asks for
 * confirmation, then removes that question together with its answer from
 * model history (via the Host `/deluser` command) and hides the Q&A on screen
 * — including its entry in the right navigation rail.
 *
 * The React component is deliberately trivial: it only renders the button and
 * tracks the confirm/cancel mode. Every DOM operation and all persistence live
 * in plain module-level functions, outside React, and each is wrapped so a
 * failure can never blank the seat.
 */
window.__ModuleLoader__.load({
  id: 'dsh-edit-send',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Storage key prefix per session. */
    const KEY_PREFIX = 'dsh-edit-send:'

    /** The session currently bound to this seat (set by inject). */
    let currentSessionId = null

    /* ------------------------------------------------------------------ *
     * Persisted screen state (browser local storage)
     * ------------------------------------------------------------------ */

    function loadState(sessionId) {
      try {
        if (typeof localStorage === 'undefined' || sessionId === null) return {}
        const raw = localStorage.getItem(KEY_PREFIX + sessionId)
        if (raw === null) return {}
        const parsed = JSON.parse(raw)
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch (error) {
        return {}
      }
    }

    function saveState(sessionId, state) {
      try {
        if (typeof localStorage === 'undefined' || sessionId === null) return
        localStorage.setItem(KEY_PREFIX + sessionId, JSON.stringify(state))
      } catch (error) {
        // Storage unavailable: the delete still applies to model history.
      }
    }

    /* ------------------------------------------------------------------ *
     * Plain DOM helpers
     * ------------------------------------------------------------------ */

    function norm(value) {
      return String(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim()
    }

    /** The composer input element; multiple strategies, never trust one. */
    function composerElement() {
      try {
        const areas = document.querySelectorAll('textarea')
        if (areas.length > 0) return areas[areas.length - 1]
        const editable = document.querySelector('[contenteditable="true"]')
        if (editable !== null) return editable
        return document.querySelector('[role="textbox"]')
      } catch (error) {
        return null
      }
    }

    /** All elements in document order starting after `start` (exclusive). */
    function elementsAfter(start) {
      const out = []
      try {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
        let node = walker.currentNode
        while (node !== null && node !== start) node = walker.nextNode()
        if (node === null) return out
        let next = walker.nextNode()
        while (next !== null) {
          out.push(next)
          next = walker.nextNode()
        }
      } catch (error) {
        return out
      }
      return out
    }

    /** The smallest element whose text equals/contains `text` (outside our rows). */
    function findBubble(text) {
      const needle = norm(text)
      if (needle === '' || needle.length < 3) return null
      let best = null
      let bestLen = Infinity
      try {
        for (const el of document.querySelectorAll('*')) {
          if (el.nodeType !== 1) continue
          if (el.querySelector('[data-edit-send]')) continue
          if (el.querySelector('textarea')) continue
          const own = norm(el.textContent)
          if (own === '' || own.length > 400) continue
          if (own.indexOf(needle) === -1) continue
          if (own.length < bestLen) {
            best = el
            bestLen = own.length
          }
        }
      } catch (error) {
        return null
      }
      return best
    }

    /** The next message's trigger row at or after document position of `el`. */
    function nextTriggerRowAfter(el) {
      try {
        const rows = document.querySelectorAll('[data-edit-send]')
        for (const row of rows) {
          if (row === el || (el !== null && el.contains(row))) continue
          if (el === null) return row
          if (el.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING) return row
        }
      } catch (error) {
        return null
      }
      return null
    }

    /**
     * Hide every element after `start` until `boundary` (exclusive). The
     * composer (`noHide`) is an absolute stop; without a boundary the walk
     * stops at the next trigger row so only the targeted Q&A hides.
     */
    function hideBetween(start, boundary, noHide) {
      try {
        const list = elementsAfter(start)
        for (const el of list) {
          if (noHide !== null && (el === noHide || el.contains(noHide))) return
          if (el.querySelector('textarea')) return
          if (boundary === null) {
            if (el.querySelector('[data-edit-send]')) return
          } else if (el === boundary || el.contains(boundary)) {
            continue
          } else {
            try {
              if (boundary.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) return
            } catch (error) {
              return
            }
          }
          el.style.display = 'none'
        }
      } catch (error) {
        // Never let hiding throw into React.
      }
    }

    /** Hide right-rail entries previewing this question's text. */
    function hideRail(text) {
      const needle = norm(text)
      if (needle === '') return
      const shorter = [needle.slice(0, 30), needle.slice(0, 18), needle.slice(0, 10), needle.slice(0, 6)]
        .filter(value => value !== '')
      try {
        for (const el of document.querySelectorAll('*')) {
          if (el.nodeType !== 1) continue
          if (el.querySelector('[data-edit-send]')) continue
          if (el.querySelector('textarea')) continue
          const own = norm(el.textContent)
          if (own === '' || own.length > 400) continue
          if (!shorter.some(piece => own.indexOf(piece) !== -1)) continue
          el.style.display = 'none'
        }
      } catch (error) {
        // ignore
      }
    }

    /**
     * Hide one deleted Q&A on screen. The turn's DOM order is not guaranteed
     * (the tail button may render before the answer), so hide from the
     * question bubble forward until the SECOND trigger row: that span
     * covers the question, the answer, and the button in either order.
     */
    function hideDeletedByText(text) {
      try {
        const bubble = findBubble(text)
        if (bubble !== null) {
          const list = elementsAfter(bubble)
          let seenRows = 0
          for (const el of list) {
            if (el.querySelector('textarea')) break
            if (el.querySelector('[data-edit-send]')) {
              seenRows += 1
              if (seenRows >= 2) break
              continue
            }
            el.style.display = 'none'
          }
        }
        hideRail(text)
      } catch (error) {
        // ignore
      }
    }

    /** Reapply every persisted deletion of this session. */
    function restoreAll() {
      try {
        const state = loadState(currentSessionId)
        for (const messageId of Object.keys(state)) {
          const entry = state[messageId]
          if (entry === null || typeof entry !== 'object') continue
          if (entry.status !== 'deleted') continue
          hideDeletedByText(entry.oldText || '')
        }
      } catch (error) {
        // ignore
      }
    }

    /** Schedule work safely, whichever timer source is available. */
    function defer(fn, ms) {
      try {
        if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
          window.setTimeout(fn, ms)
          return
        }
      } catch (error) {
        // fall through to the global timer
      }
      try {
        if (typeof setTimeout === 'function') setTimeout(fn, ms)
      } catch (error) {
        // no timer available; the work simply does not run
      }
    }

    /* ------------------------------------------------------------------ *
     * Reapply on every React re-render (DOM surgery is wiped by re-renders)
     * ------------------------------------------------------------------ */

    let observer = null
    let observerTimer = null

    function ensureObserver() {
      if (observer !== null) return
      try {
        observer = new MutationObserver(() => {
          if (observerTimer !== null) return
          observerTimer = 1
          defer(() => {
            observerTimer = null
            restoreAll()
          }, 300)
        })
        observer.observe(document.body, { childList: true, subtree: true })
      } catch (error) {
        observer = null
      }
    }

    /* ------------------------------------------------------------------ *
     * Chat node store helpers (used to resolve the clicked message)
     * ------------------------------------------------------------------ */

    function collectUserNodes(store) {
      try {
        if (store !== null && typeof store === 'object' && typeof store.values === 'function') {
          return store.values().filter(node => node !== null && typeof node === 'object' && node.kind === 'user')
        }
        const out = []
        for (const key of Object.keys(store || {})) {
          const node = store[key]
          if (node !== null && typeof node === 'object' && node.kind === 'user') out.push(node)
        }
        return out
      } catch (error) {
        return []
      }
    }

    function nodeText(node) {
      try {
        return (node.data.content || [])
          .filter(block => block !== null && typeof block === 'object' && block.type === 'text')
          .map(block => block.text)
          .join('')
      } catch (error) {
        return ''
      }
    }

    /** Candidate texts rendered after the row (the bubble itself). */
    function bubbleTexts(root) {
      const texts = []
      try {
        let el = root
        for (let level = 0; level < 3; level += 1) {
          if (el === null) break
          texts.length = 0
          let sib = el.nextElementSibling
          while (sib !== null && texts.length < 6) {
            const text = (sib.textContent || '').trim()
            if (text !== '') texts.push(text)
            sib = sib.nextElementSibling
          }
          if (texts.length > 0) return texts
          el = el.parentElement
        }
      } catch (error) {
        return texts
      }
      return texts
    }

    /** Resolve the message this row belongs to. */
    function resolveTarget(nodes, root) {
      const texts = bubbleTexts(root)
      if (texts.length === 0) return { error: '未找到消息文本' }
      let found = null
      try {
        for (const text of texts) {
          for (const node of collectUserNodes(nodes)) {
            const text2 = nodeText(node)
            if (norm(text2) === '' || norm(text2) !== norm(text)) continue
            const seq = typeof node.anchorSeq === 'number' ? node.anchorSeq : 0
            if (found === null || seq > found.seq) {
              found = { messageId: String(node.data.messageId), text: text2, seq }
            }
          }
        }
      } catch (error) {
        return { error: '匹配消息失败' }
      }
      return found === null ? { error: '无法定位这条消息' } : found
    }

    /** Extract the turn number from either owner shape: a plain number, a
     * TurnRef ({ turn: N }), or a TurnLocation ({ kind, turn: { turn: N } }). */
    function turnNumberOf(turn) {
      if (typeof turn === 'number') return turn
      if (turn === null || typeof turn !== 'object') return undefined
      if (typeof turn.turn === 'number') return turn.turn
      const inner = turn.turn
      if (inner !== null && typeof inner === 'object' && typeof inner.turn === 'number') return inner.turn
      return undefined
    }

    /** Resolve the question that opened this turn (data-driven, no DOM guessing). */
    function resolveTurnQuestion(nodes, turn) {
      try {
        const turnNumber = turnNumberOf(turn)
        if (typeof turnNumber !== 'number') return { error: '回合未定位' }
        const users = collectUserNodes(nodes)
        let best = null
        for (const node of users) {
          const location = node.location
          if (location === null || typeof location !== 'object') continue
          if (location.kind !== 'step' && location.kind !== 'turn') continue
          if (location.turn.turn !== turnNumber) continue
          const seq = typeof node.anchorSeq === 'number' ? node.anchorSeq : 0
          if (best === null || seq < best.seq) {
            best = { messageId: String(node.data.messageId), text: nodeText(node), seq }
          }
        }
        if (best !== null) return best
        // Fallback: the earliest user node still visible in the window.
        const fallback = collectUserNodes(nodes)
          .map(node => ({ messageId: String(node.data.messageId), text: nodeText(node), seq: typeof node.anchorSeq === 'number' ? node.anchorSeq : 0 }))
          .sort((left, right) => left.seq - right.seq)[0]
        return fallback === undefined ? { error: '找不到该回合的问题' } : fallback
      } catch (error) {
        return { error: '解析回合失败' }
      }
    }

    /* ------------------------------------------------------------------ *
     * Styles
     * ------------------------------------------------------------------ */

    const rowStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 6,
      padding: '2px 0',
      margin: '2px 0',
      fontSize: 12,
      lineHeight: '18px',
    }

    const baseButton = {
      fontSize: 12,
      lineHeight: '18px',
      padding: '1px 8px',
      borderRadius: 4,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
      fontFamily: 'inherit',
    }

    const dangerButton = {
      ...baseButton,
      border: '1px solid var(--dsw-alias-state-error-primary)',
      color: 'var(--dsw-alias-state-error-primary)',
    }

    /** Locale lookup with a guaranteed fallback label. */
    function label(t, key, fallback) {
      try {
        const value = typeof t === 'function' ? t(key) : null
        return typeof value === 'string' && value !== '' ? value : fallback
      } catch (error) {
        return fallback
      }
    }

    /** One delete row in a completed Turn's tail area. */
    function DeleteTail(props) {
      const [confirming, setConfirming] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      const nodes = (() => {
        try {
          return typeof props.useChat === 'function' ? props.useChat(snapshot => snapshot.nodes) : null
        } catch (error) {
          return null
        }
      })()
      const turn = props.turn

      async function doDelete() {
        const remove = props.remove
        if (typeof remove !== 'function' || turn === undefined) {
          setError('命令不可用')
          return
        }
        const target = resolveTurnQuestion(nodes, turn)
        if (target.error !== undefined) {
          setError(target.error)
          return
        }
        setBusy(true)
        setError('')
        let result
        try {
          result = await remove(target.messageId)
        } catch (error) {
          result = { ok: false, error: String(error) }
        }
        setBusy(false)
        if (!result || result.ok !== true) {
          setError((result && result.error) || '删除失败')
          return
        }
        try {
          if (currentSessionId !== null) {
            const state = loadState(currentSessionId)
            state[target.messageId] = { status: 'deleted', oldText: target.text }
            saveState(currentSessionId, state)
          }
          hideDeletedByText(target.text)
        } catch (error) {
          // Screen update failed; model history already changed.
        }
        setConfirming(false)
      }

      if (confirming) {
        return h('div', { style: rowStyle, 'data-edit-send': 'confirm' }, [
          h('button', {
            type: 'button',
            style: dangerButton,
            disabled: busy,
            onClick: () => { void doDelete() },
          }, label(props.t, 'confirmDelete', '确认删除')),
          h('button', {
            type: 'button',
            style: baseButton,
            disabled: busy,
            onClick: () => { setConfirming(false) },
          }, label(props.t, 'cancel', '取消')),
          error === '' ? null : h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error),
        ])
      }

      return h('div', { style: rowStyle, 'data-edit-send': 'idle' },
        h('button', {
          type: 'button',
          style: baseButton,
          disabled: busy,
          onClick: () => { setConfirming(true) },
        }, label(props.t, 'trigger', '删除此问答')))
    }

    /* ------------------------------------------------------------------ *
     * Plugin body
     * ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        try {
          ctx.effect(() => ctx.locale.register('editSend', {
            zh: { trigger: '删除', confirmDelete: '确认删除', cancel: '取消' },
            en: { trigger: 'Delete', confirmDelete: 'Confirm delete', cancel: 'Cancel' },
          }), 'edit-send: dictionaries')
        } catch (error) {
          // Dictionaries are optional: labels have fallbacks.
        }

        // The turnTail seat is a LIST seat: multiple plugins coexist here
        // without election conflicts (unlike the user.before chain seat).
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'dsh-edit-send-delete',
          order: 10,
          locale: 'editSend',
          inject: (sessionId) => {
            currentSessionId = typeof sessionId === 'string' ? sessionId : null
            ensureObserver()
            // Reapply persisted deletions for the session being opened.
            defer(restoreAll, 0)
            defer(restoreAll, 1500)
            return {
              remove: async (messageId) => {
                try {
                  const reply = await ctx.remote.commands.execute(sessionId, `/deluser ${messageId}`, [])
                  if (!reply || reply.ok === false) {
                    return { ok: false, error: (reply && reply.error && reply.error.message) || '命令执行失败' }
                  }
                  const outcome = reply.value && reply.value.result
                  if (!outcome) return { ok: false, error: '命令无返回' }
                  if (outcome.kind === 'error') return { ok: false, error: outcome.text || '删除失败' }
                  return { ok: true }
                } catch (error) {
                  return { ok: false, error: String(error) }
                }
              },
            }
          },
        }, DeleteTail))
      },
    }
  },
})
