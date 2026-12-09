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
      border: `1px solid ${danger ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-border-l1)'}`,
      background: 'var(--dsw-alias-bg-layer-1)',
      color: danger ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-secondary)',
      cursor: 'pointer',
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

    /** The composer input element (bottom of the page); reference-based so the
     * hiding walk can never lose it regardless of inner structure. */
    function composerElement() {
      try {
        const all = document.querySelectorAll('textarea')
        if (all.length > 0) return all[all.length - 1]
        return document.querySelector('[contenteditable="true"]') || null
      } catch {
        return null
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

    /** Collect assistant nodes from the Chat node store. */
    function collectAssistantNodes(store) {
      if (store !== null && typeof store === 'object' && typeof store.values === 'function') {
        return store.values().filter(node => node !== null && typeof node === 'object' && node.kind === 'assistant-step')
      }
      const out = []
      for (const key of Object.keys(store || {})) {
          const node = store[key]
          if (node !== null && typeof node === 'object' && node.kind === 'assistant-step') out.push(node)
        }
      return out
    }

    /** The newest assistant answer's text from the Chat snapshot. */
    function newestAnswerText(nodes) {
      const assistants = collectAssistantNodes(nodes)
        .map(node => ({ seq: typeof node.anchorSeq === 'number' ? node.anchorSeq : 0, text: (node.data && node.data.blocks || [])
          .filter(block => block !== null && typeof block === 'object' && block.kind === 'text')
          .map(block => block.text || '')
          .join('') }))
        .filter(entry => entry.text !== '')
        .sort((left, right) => left.seq - right.seq)
      const last = assistants[assistants.length - 1]
      return last === undefined ? '' : last.text
    }

    /** Find the DOM element rendering `text` (normalized prefix match, smallest). */
    function findAnswerElement(text) {
      if (text === '') return null
      const needle = text.replace(/\s+/g, ' ').trim().slice(0, 40)
      if (needle === '') return null
      let best = null
      try {
        for (const candidate of document.querySelectorAll('*')) {
          if (candidate.nodeType !== 1) continue
          const own = (candidate.textContent || '').replace(/\s+/g, ' ')
          if (own.indexOf(needle) === -1) continue
          if (best === null || own.length < best.textContent.length) best = candidate
        }
      } catch {
        return null
      }
      return best
    }

    /** Move the answer element (unwrapped to its turn row) after `anchor`. */
    function moveAnswerAfter(row, answerEl, anchor) {
      // Unwrap wrapper layers to the turn-level element.
      let el = answerEl
      let guard = 0
      while (guard < 10) {
        guard += 1
        if (el === null || el.children.length === 0 || el.children.length > 1) break
        el = el.children[0]
      }
      const parent = el.parentElement
      if (parent === null || row.parentElement === null) return
      const siblings = Array.prototype.slice.call(parent.children)
      const start = siblings.indexOf(el)
      if (start === -1) return
      const items = []
      for (let i = start; i >= 0; i -= 1) {
        const sib = siblings[i]
        if (sib.querySelector('[data-edit-send]')) break
        items.unshift(sib)
      }
      let end = start + 1
      while (end < siblings.length) {
        const sib = siblings[end]
        if (sib.querySelector('[data-edit-send]')) break
        if (sib.querySelector('textarea')) break
        items.push(sib)
        end += 1
      }
      if (items.length === 0) return
      // Land the answer after the replacement question text (or the row).
      let ref = anchor !== null && anchor.isConnected ? anchor.nextSibling : row.nextSibling
      for (const item of items) row.parentNode.insertBefore(item, ref)
    }

    /**
     * Hide the stale content below an edit, keeping the new answer visible.
     * The edited question is always the latest one, so the new answer renders
     * right below it naturally — no moving needed. The boundary is the new
     * answer itself (located from the snapshot text).
     */
    function scheduleEditScreen(row, inserted, nodes, onFail) {
      const delays = [0, 600, 1500, 3000, 5000, 8000]
      let index = 0
      function attempt() {
        const answerEl = findAnswerElement(newestAnswerText(nodes))
        if (answerEl === null || answerEl === inserted || answerEl.contains(inserted)) {
          if (index < delays.length - 1) {
            index += 1
            window.setTimeout(attempt, delays[index])
          } else if (onFail !== undefined) {
            onFail()
          }
          return
        }
        hideRange(inserted, answerEl, composerElement())
      }
      attempt()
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

    /**
     * Reapply the persisted screen state for one message. React re-renders
     * wipe DOM surgery, so this runs after every re-render (via the observer)
     * and right after an edit/delete succeeds. Idempotent by design.
     */
    function applyPersisted(sid, nodes, rootRef, onFail) {
      const target = resolveTarget(nodes, rootRef)
      if (target.diagnostic !== undefined) return
      const state = loadState(sid)
      const entry = state[target.messageId]
      if (entry === undefined) return
      const root = rootRef.current
      if (root === null) return
      if (entry.status === 'deleted') {
        const visible = bubbleTextsFromDom(root)
        if (visible.length > 0) {
          const hidden = hideRange(root, findNextTriggerRow(root), composerElement())
          if (hidden.length === 0 && onFail !== undefined) {
            onFail(`diag: delete hid nothing; ${describeDom(root)}`)
          }
        }
      } else if (entry.status === 'edited') {
        const norm = (value) => value.replace(/\s+/g, ' ').trim()
        const alreadyCorrect = bubbleTextsFromDom(root).some(text => norm(text) === norm(entry.text || ''))
        if (!alreadyCorrect) {
          let inserted = root.parentElement !== null
            ? root.parentElement.querySelector('[data-edit-send-replacement]')
            : null
          if (inserted === null) inserted = showReplacementText(root, entry.text || '')
          scheduleEditScreen(root, inserted, nodes, () => {
            if (onFail !== undefined) onFail(`diag: edit marker not found; ${describeDom(root)}`)
          })
          // Safety net: React re-renders may wipe the replacement; keep the
          // question visible at all times.
          window.setTimeout(() => {
            const root2 = rootRef.current
            if (root2 === null) return
            const cur = root2.parentElement !== null
              ? root2.parentElement.querySelector('[data-edit-send-replacement]')
              : null
            if (cur === null || !cur.isConnected || cur.style.display === 'none') {
              const fresh = showReplacementText(root2, entry.text || '')
              hideRange(fresh, findNextTriggerRow(fresh), composerElement())
            }
          }, 4000)
        }
      }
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
        // The screen follows the edit: persist the state and reapply it now;
        // the observer re-applies after every React re-render (the re-answer
        // streaming would otherwise wipe the surgery).
        committedRef.current = true
        setStatus('edited')
        setMode('collapsed')
        const sid = typeof props.sessionId === 'string' ? props.sessionId : null
        if (sid !== null) {
          const state = loadState(sid)
          state[target.messageId] = { status: 'edited', text: draft }
          saveState(sid, state)
          applyPersisted(sid, nodes, rootRef, (message) => { setError(message); setDiag(message) })
          setDiag(`编辑目标=${target.messageId}`)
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
          state[target.messageId] = { status: 'deleted' }
          saveState(sid, state)
          applyPersisted(sid, nodes, rootRef, (message) => { setError(message); setDiag(message) })
          const root = rootRef.current
          if (root !== null) {
            const boundary = findNextTriggerRow(root)
            const hidden = hideRange(root, boundary, composerElement())
            setDiag(`删除目标=${target.messageId} 边界=${boundary === null ? '无(最后一条)' : boundary.tagName} 隐藏=${hidden.length}项`)
          }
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
