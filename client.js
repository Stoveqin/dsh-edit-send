/**
 * Client half of the dsh-edit-send bundle: a "Delete ▾" row beside every
 * sent user message. Clicking it asks for confirmation, then removes that
 * question together with its answer from model history (Host command) and
 * hides the Q&A on screen — including its entry in the right navigation
 * rail. Screen state persists across restarts.
 */
window.__ModuleLoader__.load({
  id: 'dsh-edit-send',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useRef } = React

    /** Dictionary namespace owned by this plugin. */
    const NS = 'editSend'

    const zh = {
      trigger: '删除 ▾',
      confirmDelete: '确认删除问答',
      cancel: '取消',
      deleteFailed: '删除失败',
      deletedPlaceholder: '此问答已删除（模型历史中已移除）',
    }

    const en = {
      trigger: 'Delete ▾',
      confirmDelete: 'Confirm delete Q&A',
      cancel: 'Cancel',
      deleteFailed: 'Delete failed',
      deletedPlaceholder: 'This Q&A was deleted (removed from model history)',
    }

    /** Read the persisted per-session screen state (survives a restart). */
    function loadState(sessionId) {
      try {
        const raw = localStorage.getItem(`dsh-edit-send:${sessionId}`)
        if (raw === null) return {}
        const parsed = JSON.parse(raw)
        return parsed !== null && typeof parsed === 'object' ? parsed : {}
      } catch {
        return {}
      }
    }

    /** Persist the screen state so the modified view survives a restart. */
    function saveState(sessionId, state) {
      try {
        localStorage.setItem(`dsh-edit-send:${sessionId}`, JSON.stringify(state))
      } catch {
        // Storage unavailable: the delete still applies to model history.
      }
    }

    /** Read candidate texts rendered after this row, climbing ancestors. */
    function bubbleTextsFromDom(root) {
      let el = root
      for (let level = 0; level < 3; level += 1) {
        if (el === null) return []
        const texts = []
        let sib = el.nextElementSibling
        while (sib !== null && texts.length < 6) {
          const text = (sib.textContent || '').trim()
          if (text !== '') texts.push(text)
          sib = sib.nextElementSibling
        }
        if (texts.length > 0) return texts
        el = el.parentElement
      }
      return []
    }

    /** Whether a node's text exactly matches a DOM candidate. */
    function textMatches(nodeText, candidate) {
      if (nodeText === candidate) return true
      const norm = (value) => value.replace(/\s+/g, ' ').trim()
      return norm(nodeText) !== '' && norm(nodeText) === norm(candidate)
    }

    /** Collect user-kind nodes from the Chat node store (Map-like or plain). */
    function collectUserNodes(store) {
      if (store !== null && typeof store === 'object' && typeof store.values === 'function') {
        return store.values().filter(node => node !== null && typeof node === 'object' && node.kind === 'user')
      }
      const out = []
      for (const key of Object.keys(store || {})) {
        const node = store[key]
        if (node !== null && typeof node === 'object' && node.kind === 'user') out.push(node)
      }
      return out
    }

    /** Find the Chat user node whose text matches the bubble; latest wins. */
    function findUserNode(nodes, texts) {
      let found = null
      for (const text of texts) {
        for (const node of collectUserNodes(nodes)) {
          const data = node.data
          if (data === null || typeof data !== 'object') continue
          const nodeText = (data.content || [])
            .filter(block => block !== null && typeof block === 'object' && block.type === 'text')
            .map(block => block.text)
            .join('')
          if (!textMatches(nodeText, text)) continue
          const seq = typeof node.anchorSeq === 'number' ? node.anchorSeq : 0
          if (found === null || seq > found.seq) {
            found = { messageId: String(data.messageId), text: nodeText, seq }
          }
        }
      }
      return found
    }

    /** Resolve and return the message this row belongs to, or a diagnostic. */
    function resolveTarget(nodes, rootRef) {
      const texts = bubbleTextsFromDom(rootRef.current)
      if (texts.length === 0) {
        return { diagnostic: 'resolve-failed: no DOM text near the row' }
      }
      const found = findUserNode(nodes, texts)
      if (found === null) {
        return { diagnostic: `resolve-failed: dom text "${texts[0].slice(0, 40)}…" matched no user node` }
      }
      return found
    }

    /** The composer input element; multiple strategies, never trust one. */
    function composerElement() {
      try {
        const all = document.querySelectorAll('textarea')
        if (all.length > 0) return all[all.length - 1]
        const editable = document.querySelector('[contenteditable="true"]')
        if (editable !== null) return editable
        return document.querySelector('[role="textbox"]')
      } catch {
        return null
      }
    }

    /**
     * Hide every element after `start` that precedes `boundary` in document
     * order. `noHide` (the composer) is an absolute stop. With no boundary,
     * halts at the next trigger row so only the targeted Q&A hides.
     */
    function hideRange(start, boundary, noHide) {
      let walker = null
      try {
        walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
      } catch {
        return []
      }
      let el = walker.currentNode
      while (el !== null && el !== start) el = walker.nextNode()
      if (el === null) return []
      const hide = []
      let cur = walker.nextNode()
      while (cur !== null) {
        if (noHide !== null && (cur === noHide || cur.contains(noHide))) break
        if (cur.querySelector('textarea')) break
        if (boundary === null && cur.querySelector('[data-edit-send]')) break
        if (boundary !== null) {
          if (cur === boundary || cur.contains(boundary)) {
            cur = walker.nextNode()
            continue
          }
          if (afterPosition(boundary, cur)) break
        }
        hide.push(cur)
        if (hide.length >= 200) break
        cur = walker.nextNode()
      }
      hide.forEach(node => { node.style.display = 'none' })
      return hide
    }

    /** Whether `cur` follows `boundary` in document order. */
    function afterPosition(boundary, cur) {
      try {
        return !!(boundary.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING)
      } catch {
        return true
      }
    }

    /** The next message's trigger row (the delete boundary). */
    function findNextTriggerRow(start) {
      let walker = null
      try {
        walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
      } catch {
        return null
      }
      let el = walker.currentNode
      while (el !== null && el !== start) el = walker.nextNode()
      if (el === null) return null
      let cur = walker.nextNode()
      while (cur !== null) {
        if (cur.querySelector('textarea')) return null
        if (cur !== start && cur.querySelector('[data-edit-send]')) return cur
        cur = walker.nextNode()
      }
      return null
    }

    /** Hide navigation-rail items that display a question's text (right rail). */
    function hideRailByText(questionText) {
      if (questionText === '') return
      const norm = (value) => value.replace(/\s+/g, ' ').trim()
      const full = norm(questionText)
      if (full === '') return
      const needles = [full.slice(0, 30), full.slice(0, 20), full.slice(0, 12), full.slice(0, 8)]
        .filter(value => value !== '')
      try {
        for (const el of document.querySelectorAll('*')) {
          if (el.nodeType !== 1) continue
          if (el.querySelector('[data-edit-send]')) continue // in the conversation flow
          if (el.querySelector('textarea')) continue
          const text = norm(el.textContent || '')
          if (text.length === 0 || text.length > 500) continue // compact previews
          if (!needles.some(needle => text.indexOf(needle) !== -1)) continue
          el.style.display = 'none'
        }
      } catch {
        // ignore
      }
    }

    /**
     * Reapply the persisted deleted state for one message: hide the stale
     * conversation content and the matching navigation-rail item. Runs after
     * every React re-render (observer) and right after a delete succeeds.
     */
    function applyDeleted(sid, nodes, rootRef) {
      const target = resolveTarget(nodes, rootRef)
      if (target.diagnostic !== undefined) return
      const state = loadState(sid)
      const entry = state[target.messageId]
      if (entry === undefined || entry.status !== 'deleted') return
      const root = rootRef.current
      if (root === null) return
      const visible = bubbleTextsFromDom(root)
      if (visible.length > 0) {
        hideRange(root, findNextTriggerRow(root), composerElement())
      }
      hideRailByText(entry.oldText || '')
    }

    /** The registered re-appliers, one per mounted row. */
    const reappliers = new Set()
    let observer = null
    let observerTimer = null

    /** Watch React re-renders and reapply every row's screen state. */
    function ensureObserver() {
      if (observer !== null) return
      observer = new MutationObserver(() => {
        if (observerTimer !== null) return
        observerTimer = window.setTimeout(() => {
          observerTimer = null
          for (const apply of reappliers) {
            try { apply() } catch (error) { /* ignore */ }
          }
        }, 250)
      })
      try {
        observer.observe(document.body, { childList: true, subtree: true })
      } catch (error) {
        observer = null
      }
    }

    const rowStyle = {
      display: 'flex',
      alignItems: 'center',
      gap: 8,
      padding: '2px 0',
      fontSize: 12,
      color: 'var(--dsw-alias-label-secondary)',
    }

    const buttonStyle = (danger) => ({
      fontSize: 12,
      lineHeight: '20px',
      padding: '0 10px',
      borderRadius: 6,
      border: 'none',
      background: 'transparent',
      color: danger ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
      textDecoration: 'none',
    })

    /** One Delete row beside a sent user message. */
    function ActionsRow(props) {
      const t = props.t
      const remove = props.remove
      const nodes = typeof props.useChat === 'function'
        ? props.useChat(snapshot => snapshot.nodes)
        : {}
      const [mode, setMode] = useState('collapsed')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const rootRef = useRef(null)
      const [nodesReady, setNodesReady] = useState(false)

      React.useEffect(() => {
        if (collectUserNodes(nodes).length > 0) setNodesReady(true)
      }, [nodes])

      // Register this row's screen-state re-applier for deleted Q&As.
      React.useEffect(() => {
        if (!nodesReady) return undefined
        const sid = typeof props.sessionId === 'string' ? props.sessionId : null
        if (sid === null) return undefined
        // Prune entries for messages that no longer exist in this window.
        const state = loadState(sid)
        const live = {}
        for (const node of collectUserNodes(nodes)) {
          const data = node.data
          if (data !== null && typeof data !== 'object') continue
          live[String(data.messageId)] = true
        }
        const pruned = {}
        for (const key of Object.keys(state)) {
          if (live[key]) pruned[key] = state[key]
        }
        saveState(sid, pruned)
        const apply = () => applyDeleted(sid, nodes, rootRef)
        reappliers.add(apply)
        ensureObserver()
        apply()
        return () => { reappliers.delete(apply) }
      }, [nodesReady, nodes])

      async function runDelete() {
        if (remove === undefined) {
          setError(t('deleteFailed'))
          return
        }
        const target = resolveTarget(nodes, rootRef)
        if (target.diagnostic !== undefined) {
          setError(target.diagnostic)
          return
        }
        setBusy(true)
        setError(null)
        const result = await remove(target.messageId)
        setBusy(false)
        if (!result.ok) {
          setError(result.error || t('deleteFailed'))
          return
        }
        // The screen follows the delete: persist the state and reapply now;
        // the observer keeps it applied across React re-renders.
        setMode('collapsed')
        const sid = typeof props.sessionId === 'string' ? props.sessionId : null
        if (sid !== null) {
          const state = loadState(sid)
          state[target.messageId] = { status: 'deleted', oldText: target.text }
          saveState(sid, state)
          applyDeleted(sid, nodes, rootRef)
        }
      }

      if (mode === 'confirm') {
        return h('div', { ref: rootRef, style: rowStyle }, [
          h('button', {
            type: 'button',
            style: buttonStyle(true),
            disabled: busy,
            onClick: () => { void runDelete() },
          }, t('confirmDelete')),
          h('button', {
            type: 'button',
            style: buttonStyle(false),
            disabled: busy,
            onClick: () => { setMode('collapsed') },
          }, t('cancel')),
          error === null ? null : h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error),
        ])
      }

      return h('div', {
        ref: rootRef,
        style: rowStyle,
        'data-edit-send': 'sent',
      }, h('button', {
        type: 'button',
        style: buttonStyle(false),
        disabled: busy,
        onClick: () => { setMode('confirm') },
      }, t('trigger')))
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'edit-send: dictionaries')
        ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
          name: 'conversation.chat.user.before',
          locale: NS,
          select: (owner) => (owner !== null && typeof owner === 'object'
            && (owner.kind === 'user' || owner.kind === 'steering')) ? {} : null,
          inject: (sessionId) => ({
            remove: async (messageId) => {
              const result = await ctx.remote.commands.execute(sessionId, `/deluser ${messageId}`, [])
              if (result === undefined || result.ok === false) {
                return { ok: false, error: (result && result.error && result.error.message) || 'delete command failed' }
              }
              const outcome = result.value && result.value.result
              if (outcome === undefined) return { ok: false, error: 'delete command failed' }
              if (outcome.kind === 'error') return { ok: false, error: outcome.text || 'delete failed' }
              return { ok: true }
            },
          }),
        }, ActionsRow))
      },
    }
  },
})
