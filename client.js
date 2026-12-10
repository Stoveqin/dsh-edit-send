/**
 * Client half of the edit-send bundle: a small "Edit ▾" row rendered directly
 * inside every sent user message bubble (through Chat's own
 * `conversation.chat.user.before` chain seat, which the official user
 * renderer calls itself). Clicking it reveals Edit / Delete options:
 * editing rewrites the message and re-answers it, deleting removes the
 * question together with its answer. Both operations run the Host
 * `/edituser` and `/deluser` commands, so the UI, the commands, and the
 * agent tool share one Host operation.
 *
 * The chain seat receives only { source, kind }, so the row resolves its
 * message identity by reading the bubble text from the DOM and matching it
 * against the Chat snapshot's user nodes.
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
      trigger: '编辑 ▾',
      deleteOnly: '删除 ▾',
      edit: '编辑',
      delete: '删除',
      save: '保存并重新回答',
      cancel: '取消',
      confirmDelete: '确认删除问答',
      editFailed: '编辑失败',
      deleteFailed: '删除失败',
      resolveFailed: '无法定位这条消息',
      deletedPlaceholder: '此问答已删除（模型历史中已移除）',
      editedPlaceholder: '已编辑，模型看到的是修改后的内容',
      placeholder: '输入修改后的内容…',
    }

    const en = {
      trigger: 'Edit ▾',
      deleteOnly: 'Delete ▾',
      edit: 'Edit',
      delete: 'Delete',
      save: 'Save and re-answer',
      cancel: 'Cancel',
      confirmDelete: 'Confirm delete Q&A',
      editFailed: 'Edit failed',
      deleteFailed: 'Delete failed',
      resolveFailed: 'Cannot locate this message',
      deletedPlaceholder: 'This Q&A was deleted (removed from model history)',
      editedPlaceholder: 'Edited; the model sees the corrected text',
      placeholder: 'Enter the replacement text…',
    }

    /** UTF-8 safe base64 for the command transport. */
    function toBase64(text) {
      const bytes = new TextEncoder().encode(text)
      let binary = ''
      for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
      return btoa(binary)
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
        // Storage unavailable: the edit still applies to model history.
      }
    }

    /** Read candidate texts rendered after this row, climbing ancestors (the chain outlet may wrap the component). */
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

    /** Whether a node's text exactly matches a DOM candidate (strict: no
     * substring guessing — that is what deleted the wrong Q&A). */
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

    /** Find the Chat user node whose text matches one of the DOM candidates; latest wins. */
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

    const textareaStyle = {
      width: '100%',
      minHeight: 68,
      fontSize: 13,
      padding: '6px 8px',
      borderRadius: 6,
      border: '1px solid var(--dsw-alias-border-l1)',
      background: 'var(--dsw-alias-bg-layer-1)',
      color: 'var(--dsw-alias-label-primary)',
      resize: 'vertical',
      fontFamily: 'inherit',
      boxSizing: 'border-box',
    }

    /** Resolve and return the message this row belongs to, or a diagnostic on failure. */
    function resolveTarget(nodes, rootRef) {
      const texts = bubbleTextsFromDom(rootRef.current)
      if (texts.length === 0) {
        return { diagnostic: `resolve-failed: no DOM text near the row (dom=${JSON.stringify(texts).slice(0, 80)})` }
      }
      const found = findUserNode(nodes, texts)
      if (found === null) {
        const nodeCount = collectUserNodes(nodes).length
        return { diagnostic: `resolve-failed: dom text ${JSON.stringify(texts[0]).slice(0, 60)}… matched no user node (nodes=${nodeCount})` }
      }
      return found
    }

    /** The rendered text elements after this row, for inline editing. */
    function followingTextElements(root) {
      let el = root
      for (let level = 0; level < 3; level += 1) {
        if (el === null) return []
        const elements = []
        let sib = el.nextElementSibling
        while (sib !== null) {
          if ((sib.textContent || '').trim() !== '') elements.push(sib)
          sib = sib.nextElementSibling
        }
        if (elements.length > 0) return elements
        el = el.parentElement
      }
      return []
    }

    /** The element's own text (not descendants'), so boundaries match without wrapper false positives. */
    function directText(el) {
      let out = ''
      const children = Array.prototype.slice.call(el.childNodes)
      for (const child of children) {
        if (child.nodeType === 3) out += child.nodeValue || ''
      }
      return out
    }

    /** Whether `cur` follows `boundary` in document order. */
    function afterPosition(boundary, cur) {
      try {
        return !!(boundary.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING)
      } catch {
        return true
      }
    }

    /**
     * Hide every element after `start` that precedes `boundary` in document
     * order. Elements containing the boundary are skipped (their stale
     * descendants are hidden individually); the boundary subtree survives.
     * `noHide` (the composer) is an absolute stop: never hidden and never an
     * ancestor of a hidden element. Returns the hidden list.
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
        // Universal boundary: another trigger row (every message owns one).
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

    /** Describe the DOM around `start` (parent chain + siblings) for diagnostics. */
    function describeDom(start) {
      const lines = []
      let el = start
      for (let level = 0; level < 4; level += 1) {
        if (el === null) break
        const parts = []
        let sib = el.nextElementSibling
        let n = 0
        while (sib !== null && n < 5) {
          parts.push(`<${sib.tagName}> "${(sib.textContent || '').trim().slice(0, 30)}"`)
          sib = sib.nextElementSibling
          n += 1
        }
        lines.push(`L${level + 1} <${el.tagName}> after: ${parts.join(' | ') || '(none)'}`)
        el = el.parentElement
      }
      return lines.join(' ; ')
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
     * Apply the edited view: below the trigger row, keep only the newest
     * answer and any later questions (trigger rows); hide everything else.
     * Kept chains stop at the trigger row's own level (never climb to body).
     * The composer always survives: detected by any means, with a positional
     * fallback over the last elements of the document.
     */
    function applyEditScreen(root) {
      const composer = composerElement()
      const ceiling = root.parentElement
      const range = []
      let walker = null
      try {
        walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
      } catch {
        return
      }
      let el = walker.currentNode
      while (el !== null && el !== root) el = walker.nextNode()
      if (el === null) return
      let cur = walker.nextNode()
      while (cur !== null) {
        if (composer !== null && (cur === composer || cur.contains(composer))) break
        range.push(cur)
        cur = walker.nextNode()
      }
      // The newest answer is the first text-bearing element scanning from
      // the end (trigger rows, timestamp labels, our replacement text are
      // skipped). If none exists, the answer has not rendered yet — hide
      // nothing and let the observer reapply when it streams in.
      const isLabel = (value) => /^\d{1,2}:\d{2}$/.test(value)
      let answerIdx = -1
      for (let i = range.length - 1; i >= 0; i -= 1) {
        const candidate = range[i]
        if (candidate.querySelector('[data-edit-send]')) continue
        if (candidate.getAttribute && candidate.getAttribute('data-edit-send-replacement')) continue
        const text = (candidate.textContent || '').trim()
        if (text !== '' && !isLabel(text)) { answerIdx = i; break }
      }
      if (answerIdx === -1) return
      // Add an element and its container chain, stopping at the trigger
      // row's own level so the whole document is never protected.
      const kept = new Set()
      const addChain = (start) => {
        let k = start
        while (k !== null && k.parentElement !== null && k.parentElement !== ceiling) {
          kept.add(k)
          k = k.parentElement
        }
        kept.add(start)
      }
      addChain(range[answerIdx])
      for (const item of range) {
        if (item.querySelector('[data-edit-send]')) { addChain(item); continue }
        if (item.getAttribute && item.getAttribute('data-edit-send-replacement')) { addChain(item); continue }
      }
      // The composer area (bottom of the page) always survives.
      if (composer !== null) addChain(composer)
      try {
        const order = []
        const w2 = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
        let n = w2.currentNode
        while (n !== null) { order.push(n); n = w2.nextNode() }
        for (const tail of order.slice(-3)) {
          let k = tail
          while (k !== null && k.parentElement !== null) { kept.add(k); k = k.parentElement }
        }
      } catch {
        // ignore
      }
      for (const item of range) {
        if (kept.has(item)) continue
        let protectsKept = false
        for (const k of kept) { if (item.contains(k)) { protectsKept = true; break } }
        if (protectsKept) continue
        item.style.display = 'none'
      }
    }

    /** Whether another trigger row follows `el` in document order (not last). */
    function isLastRow(el) {
      if (el === null) return true
      const rows = Array.prototype.slice.call(document.querySelectorAll('[data-edit-send]'))
      for (const row of rows) {
        if (row === el) continue
        try {
          if (!!(el.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)) return false
        } catch {
          return false
        }
      }
      return true
    }

    /** The text of the next user node after `messageId` (the delete boundary). */
    function nextQuestionText(nodes, messageId) {
      const users = collectUserNodes(nodes)
        .map(node => {
          const data = node.data
          const text = (data && data.content || [])
            .filter(block => block !== null && typeof block === 'object' && block.type === 'text')
            .map(block => block.text)
            .join('')
          const seq = typeof node.anchorSeq === 'number' ? node.anchorSeq : 0
          return { messageId: data === null || typeof data !== 'object' ? '' : String(data.messageId), text, seq }
        })
        .filter(entry => entry.text !== '')
        .sort((left, right) => left.seq - right.seq)
      const index = users.findIndex(entry => entry.messageId === String(messageId))
      const next = index === -1 ? null : users[index + 1] || null
      return next === null ? null : next.text
    }

    /** The next message's trigger row (the universal delete boundary). */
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

    /** Insert the corrected text where the original question was, hiding the original text. */
    function showReplacementText(root, text) {
      const div = document.createElement('div')
      div.setAttribute('data-edit-send-replacement', '')
      div.style.fontSize = '13px'
      div.style.lineHeight = '1.6'
      div.style.color = 'var(--dsw-alias-label-primary)'
      div.style.wordBreak = 'break-word'
      div.textContent = text
      root.insertAdjacentElement('afterend', div)
      // Only the edited question shows: hide the original question text.
      let el = div.nextElementSibling
      while (el !== null) {
          if ((el.textContent || '').trim() !== '') { el.style.display = 'none'; break }
          el = el.nextElementSibling
        }
      return div
    }

    /** Hide navigation-rail items that display a question's text (right rail). */
    function hideRailByText(questionText) {
      if (questionText === '') return
      const norm = (value) => value.replace(/\s+/g, ' ').trim()
      const full = norm(questionText)
      if (full === '') return
      // Progressive needles: rail previews may be truncated.
      const needles = [full.slice(0, 30), full.slice(0, 20), full.slice(0, 12), full.slice(0, 8)]
        .filter(value => value !== '')
      try {
        for (const el of document.querySelectorAll('*')) {
          if (el.nodeType !== 1) continue
          if (el.querySelector('[data-edit-send]')) continue // in the conversation flow
          if (el.querySelector('textarea')) continue
          const text = norm(el.textContent || '')
          if (text.length === 0) continue
          if (text.length > 500) continue // rail items are compact previews
          if (!needles.some(needle => text.indexOf(needle) !== -1)) continue
          el.style.display = 'none'
        }
      } catch {
        // ignore
      }
    }

    /** The smallest element whose text contains `text` (outside flow rows). */
    function findElementByText(text) {
      const norm = (value) => value.replace(/\s+/g, ' ').trim()
      const needle = norm(text)
      if (needle === '' || needle.length < 4) return null
      let best = null
      try {
        for (const el of document.querySelectorAll('*')) {
          if (el.nodeType !== 1) continue
          if (el.querySelector('[data-edit-send]')) continue
          if (el.querySelector('textarea')) continue
          const own = norm(el.textContent || '')
          if (own.indexOf(needle) === -1) continue
          if (best === null || own.length < best._ownLen) {
            el._ownLen = own.length
            best = el
          }
        }
      } catch {
        return null
      }
      return best
    }

    /** Hide an element and its container chain (up to the row's level). */
    function hideChain(el, ceiling) {
      let k = el
      while (k !== null && k.parentElement !== null && k.parentElement !== ceiling) {
        k.style.display = 'none'
        k = k.parentElement
      }
      if (k !== null) k.style.display = 'none'
    }

    /**
     * Reapply the persisted screen state for one message: hide the stale
     * conversation content and the matching navigation-rail item. React
     * re-renders wipe DOM surgery, so this runs after every re-render
     * (via the observer) and right after an edit/delete succeeds.
     */
    function applyPersisted(sid, nodes, rootRef, onFail) {
      const target = resolveTarget(nodes, rootRef)
      if (target.diagnostic !== undefined) return
      const state = loadState(sid)
      const entry = state[target.messageId]
      if (entry === undefined) return
      const root = rootRef.current
      if (root === null) return
      if (entry.status === 'edited') {
        // Precise: hide the old question bubble (by its text) and the old
        // answer right below it; the new question renders natively below.
        const oldQ = findElementByText(entry.oldText || '')
        if (oldQ !== null) {
          hideChain(oldQ, root.parentElement)
          let el = oldQ.nextElementSibling
          let guard = 0
          while (el !== null && guard < 6) {
            guard += 1
            const text = (el.textContent || '').trim()
            if (text === '') { el = el.nextElementSibling; continue }
            if (/^\d{1,2}:\d{2}$/.test(text)) { el = el.nextElementSibling; continue }
            if (el.querySelector('[data-edit-send]')) break
            hideChain(el, root.parentElement)
            break
          }
        }
      } else if (entry.status === 'deleted') {
        const visible = bubbleTextsFromDom(root)
        if (visible.length > 0) {
          hideRange(root, findNextTriggerRow(root), composerElement())
        }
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

    /** One Edit trigger row inside a sent user message bubble. */
    function ActionsRow(props) {
      const t = props.t
      const edit = props.edit
      const remove = props.remove
      const nodes = typeof props.useChat === 'function'
        ? props.useChat(snapshot => snapshot.nodes)
        : {}
      const [mode, setMode] = useState('collapsed')
      const [status, setStatus] = useState('sent')
      const [draft, setDraft] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const [diag, setDiag] = useState('')
      const [isLast, setIsLast] = useState(true)
      const rootRef = useRef(null)
      const committedRef = useRef(false)
      const appliedRef = useRef(false)
      const [nodesReady, setNodesReady] = useState(false)

      // Only the latest question is editable; earlier questions get no row.
      React.useEffect(() => {
        setIsLast(isLastRow(rootRef.current))
      }, [nodes])

      // Retry the restore once the Chat window has loaded its nodes.
      React.useEffect(() => {
        if (collectUserNodes(nodes).length > 0) setNodesReady(true)
      }, [nodes])

      // Register this row's screen-state re-applier: React re-renders wipe
      // DOM surgery, so the persisted state is reapplied after every
      // re-render (observer) and right after a successful edit/delete.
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
        const apply = () => applyPersisted(sid, nodes, rootRef, (message) => setError(message))
        reappliers.add(apply)
        ensureObserver()
        apply()
        return () => { reappliers.delete(apply) }
      }, [nodesReady, nodes])

      // Inline editing: while editing, the bubble's rendered text is hidden and the
      // textarea takes its place, so the question is edited in place.
      React.useEffect(() => {
        if (mode !== 'editing') return undefined
        const root = rootRef.current
        if (root === null) return undefined
        const hidden = followingTextElements(root)
        hidden.forEach(el => { el.style.display = 'none' })
        return () => {
          if (!committedRef.current) hidden.forEach(el => { el.style.display = '' })
        }
      }, [mode])

      async function runEdit() {
        if (!isLast || edit === undefined) {
          setError(t('editFailed'))
          return
        }
        const target = resolveTarget(nodes, rootRef)
        if (target.diagnostic !== undefined) {
          setError(target.diagnostic)
          return
        }
        setBusy(true)
        setError(null)
        const result = await edit(target.messageId, draft)
        setBusy(false)
        if (!result.ok) {
          setError(result.error || t('editFailed'))
          return
        }
        // No DOM surgery: the Host removed the old exchange and submitted the
        // corrected question as a new human message. Chat renders the new
        // question and its answer natively, right below each other.
        committedRef.current = true
        setStatus('edited')
        setMode('collapsed')
        setDiag(`已编辑：修正后的问题已作为新消息发出（目标=${target.messageId}）`)
        const sid = typeof props.sessionId === 'string' ? props.sessionId : null
        if (sid !== null) {
          const state = loadState(sid)
          state[target.messageId] = { status: 'edited', text: draft, oldText: target.text }
          saveState(sid, state)
        }
      }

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
        committedRef.current = true
        setStatus('deleted')
        setMode('collapsed')
        const sid = typeof props.sessionId === 'string' ? props.sessionId : null
        if (sid !== null) {
          const state = loadState(sid)
          state[target.messageId] = { status: 'deleted', oldText: target.text }
          saveState(sid, state)
          applyPersisted(sid, nodes, rootRef, (message) => { setError(message); setDiag(message) })
        }
      }

      if (mode === 'editing') {
        return h('div', { ref: rootRef, style: rowStyle }, [
          h('textarea', {
            style: textareaStyle,
            value: draft,
            placeholder: t('placeholder'),
            onChange: (event) => { setDraft(event.target.value) },
          }),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } }, [
            h('button', {
              type: 'button',
              style: buttonStyle(false),
              disabled: busy,
              onClick: () => { void runEdit() },
            }, t('save')),
            h('button', {
              type: 'button',
              style: buttonStyle(false),
              disabled: busy,
              onClick: () => { setMode('collapsed') },
            }, t('cancel')),
            error === null ? null : h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error),
          ]),
        ])
      }

      if (status === 'deleted') {
        return h('div', {
          ref: rootRef,
          style: { ...rowStyle, opacity: 0.55 },
          'data-edit-send': 'deleted',
        }, h('span', null, t('deletedPlaceholder')))
      }

      const children = []
      if (status === 'edited') {
        children.push(h('span', { style: { flex: '0 0 auto', opacity: 0.7 } }, t('editedPlaceholder')))
      }
      if (mode === 'expanded') {
        // Only the latest question offers editing; every question offers delete.
        if (isLast) {
          children.push(h('button', {
            type: 'button',
            style: buttonStyle(false),
            disabled: busy,
            onClick: () => {
              const target = resolveTarget(nodes, rootRef)
              if (target.diagnostic === undefined) setDraft(target.text)
              setMode('editing')
            },
          }, t('edit')))
        }
        children.push(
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
        )
      } else {
        children.push(h('button', {
          type: 'button',
          style: buttonStyle(false),
          disabled: busy,
          onClick: () => { setMode('expanded') },
        }, isLast ? t('trigger') : t('deleteOnly')))
      }
      if (error !== null) {
        children.push(h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error))
      }
      const row = h('div', { ref: rootRef, style: rowStyle, 'data-edit-send': `${status}/${mode}` }, children)
      if (diag !== '') {
        return [row, h('div', {
          style: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', opacity: 0.8, padding: '1px 0', wordBreak: 'break-all', cursor: 'text', userSelect: 'all' },
          title: 'diagnostic — copy this line and send it to the plugin author',
        }, diag)]
      }
      return row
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
            edit: async (messageId, text) => {
              const result = await ctx.remote.commands.execute(sessionId, `/edituser ${messageId} ${toBase64(text)}`, [])
              if (result === undefined || result.ok === false) {
                return { ok: false, error: (result && result.error && result.error.message) || 'edit command failed' }
              }
              const outcome = result.value && result.value.result
              if (outcome === undefined) return { ok: false, error: 'edit command failed' }
              if (outcome.kind === 'error') return { ok: false, error: outcome.text || 'edit failed' }
              return { ok: true }
            },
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
