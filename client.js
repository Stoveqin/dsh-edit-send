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
      edit: '编辑',
      delete: '删除',
      save: '保存并重新回答',
      cancel: '取消',
      confirmDelete: '确认删除问答',
      editFailed: '编辑失败',
      deleteFailed: '删除失败',
      resolveFailed: '无法定位这条消息',
      placeholder: '输入修改后的内容…',
    }

    const en = {
      trigger: 'Edit ▾',
      edit: 'Edit',
      delete: 'Delete',
      save: 'Save and re-answer',
      cancel: 'Cancel',
      confirmDelete: 'Confirm delete Q&A',
      editFailed: 'Edit failed',
      deleteFailed: 'Delete failed',
      resolveFailed: 'Cannot locate this message',
      placeholder: 'Enter the replacement text…',
    }

    /** UTF-8 safe base64 for the command transport. */
    function toBase64(text) {
      const bytes = new TextEncoder().encode(text)
      let binary = ''
      for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
      return btoa(binary)
    }

    /** Read the bubble text rendered after this row inside the same container. */
    function bubbleTextFromDom(root) {
      const container = root.parentElement
      if (container === null) return ''
      for (let el = root.nextElementSibling; el !== null; el = el.nextElementSibling) {
        const text = (el.textContent || '').trim()
        if (text !== '') return text
      }
      return ''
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

    /** Compare bubble text against a node's text; exact first, whitespace-normalized fallback. */
    function textMatches(nodeText, bubbleText) {
      if (nodeText === bubbleText) return true
      const norm = (value) => value.replace(/\s+/g, ' ').trim()
      return norm(nodeText) === norm(bubbleText) && norm(nodeText) !== ''
    }

    /** Find the Chat user node whose text matches the bubble; latest wins. */
    function findUserNode(nodes, text) {
      let found = null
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

    /** Resolve and return the message this row belongs to, or null. */
    function resolveTarget(nodes, rootRef) {
      const text = bubbleTextFromDom(rootRef.current)
      if (text === '') return null
      return findUserNode(nodes, text)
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
      const [draft, setDraft] = useState('')
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const rootRef = useRef(null)

      // Inline editing: while editing, the bubble's rendered text is hidden and the
      // textarea takes its place, so the question is edited in place.
      React.useEffect(() => {
        if (mode !== 'editing') return undefined
        const root = rootRef.current
        if (root === null) return undefined
        const hidden = []
        let el = root.nextElementSibling
        while (el !== null) {
          if ((el.textContent || '').trim() !== '') hidden.push(el)
          el = el.nextElementSibling
        }
        hidden.forEach(el => { el.style.display = 'none' })
        return () => { hidden.forEach(el => { el.style.display = '' }) }
      }, [mode])

      async function runEdit() {
        if (edit === undefined) {
          setError(t('editFailed'))
          return
        }
        const target = resolveTarget(nodes, rootRef)
        if (target === null) {
          setError(t('resolveFailed'))
          return
        }
        setBusy(true)
        setError(null)
        const result = await edit(target.messageId, draft)
        setBusy(false)
        if (!result.ok) setError(result.error || t('editFailed'))
      }

      async function runDelete() {
        if (remove === undefined) {
          setError(t('deleteFailed'))
          return
        }
        const target = resolveTarget(nodes, rootRef)
        if (target === null) {
          setError(t('resolveFailed'))
          return
        }
        setBusy(true)
        setError(null)
        const result = await remove(target.messageId)
        setBusy(false)
        if (!result.ok) setError(result.error || t('deleteFailed'))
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

      const children = []
      if (mode === 'expanded') {
        children.push(
          h('button', {
            type: 'button',
            style: buttonStyle(false),
            disabled: busy,
            onClick: () => {
              const target = resolveTarget(nodes, rootRef)
              if (target !== null) setDraft(target.text)
              setMode('editing')
            },
          }, t('edit')),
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
        }, t('trigger')))
      }
      if (error !== null) {
        children.push(h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error))
      }
      return h('div', { ref: rootRef, style: rowStyle, 'data-edit-send': mode }, children)
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'edit-send: dictionaries')
        ctx.slots.inject('conversation.chat.user.before', () => ctx.slots.register({
          name: 'conversation.chat.user.before',
          locale: NS,
          select: (owner) => (owner !== null && typeof owner === 'object' && owner.kind === 'user') ? {} : null,
          inject: (sessionId) => ({
            edit: async (messageId, text) => {
              const result = await ctx.remote.commands.execute(sessionId, `/edituser ${messageId} ${toBase64(text)}`, [])
              if (result === undefined || result.result === undefined) return { ok: false, error: 'edit command failed' }
              if (result.result.kind === 'error') return { ok: false, error: result.result.text || 'edit failed' }
              return { ok: true }
            },
            remove: async (messageId) => {
              const result = await ctx.remote.commands.execute(sessionId, `/deluser ${messageId}`, [])
              if (result === undefined || result.result === undefined) return { ok: false, error: 'delete command failed' }
              if (result.result.kind === 'error') return { ok: false, error: result.result.text || 'delete failed' }
              return { ok: true }
            },
          }),
        }, ActionsRow))
      },
    }
  },
})
