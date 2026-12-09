/**
 * Client half of the edit-send bundle: a small trigger beside every sent
 * user message. One click reveals Edit / Delete options: editing opens an
 * inline textarea and, on save, rewrites the message and submits the
 * corrected text as a new turn so the model answers again; deleting asks
 * for a second click and removes the question together with its answer.
 * Both operations run the Host `/edituser` and `/deluser` commands through
 * the Remote command and session namespaces, so the UI, the commands, and
 * the agent tool share one Host operation.
 */
window.__ModuleLoader__.load({
  id: 'dsh-edit-send',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState } = React

    /** Dictionary namespace owned by this plugin. */
    const NS = 'editSend'

    const zh = {
      trigger: '编辑 ▾',
      edit: '编辑',
      delete: '删除',
      save: '保存并重新回答',
      cancel: '取消',
      confirmDelete: '确认删除问答',
      statusEdited: '已编辑',
      statusDeleted: '已删除',
      editFailed: '编辑失败',
      deleteFailed: '删除失败',
      placeholder: '输入修改后的内容…',
      deletedPlaceholder: '此问答已删除（模型历史中已移除）',
      editedPlaceholder: '此消息已编辑，模型看到的是修改后的内容',
    }

    const en = {
      trigger: 'Edit ▾',
      edit: 'Edit',
      delete: 'Delete',
      save: 'Save and re-answer',
      cancel: 'Cancel',
      confirmDelete: 'Confirm delete Q&A',
      statusEdited: 'Edited',
      statusDeleted: 'Deleted',
      editFailed: 'Edit failed',
      deleteFailed: 'Delete failed',
      placeholder: 'Enter the replacement text…',
      deletedPlaceholder: 'This Q&A was deleted (removed from model history)',
      editedPlaceholder: 'This message was edited; the model sees the corrected text',
    }

    /** UTF-8 safe base64 for the command transport. */
    function toBase64(text) {
      const bytes = new TextEncoder().encode(text)
      let binary = ''
      for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
      return btoa(binary)
    }

    /** Whether an event is a user-sent user message a human sent. */
    function isUserMessage(event) {
      return event.type === 'user/message'
        && event.data !== null
        && typeof event.data === 'object'
        && event.data.source !== null
        && typeof event.data.source === 'object'
        && event.data.source.kind === 'user'
    }

    /** Chat business definition: one trigger row per sent user message. */
    const nodeDefinition = {
      kind: 'user-message-actions',
      target: 'chat',
      match(event) {
        if (event.type !== 'user/message') return null
        const source = event.data !== null && typeof event.data === 'object'
          ? event.data.source
          : null
        if (source === null || typeof source !== 'object' || source.kind !== 'user') return null
        if (event.surfaceOp === 'append') return { id: String(event.data.id), role: 'start' }
        if (source.deleted === true) return { id: String(event.data.id), role: 'update' }
        if (source.edited === true) return { id: String(event.data.id), role: 'update' }
        return null
      },
      start(_context, match) {
        const event = match.event
        const text = event.data.content
          .filter(block => block !== null && typeof block === 'object' && block.type === 'text')
          .map(block => block.text)
          .join('')
        return {
          messageId: String(event.data.id),
          seq: event.seq,
          time: event.time,
          text,
          status: 'sent',
        }
      },
      update(context, match) {
        const source = match.event.data !== null && typeof match.event.data === 'object'
          ? match.event.data.source
          : null
        if (source === null || source.kind !== 'user') return context.state
        if (source.deleted === true) return { ...context.state, status: 'deleted' }
        if (source.edited === true) return { ...context.state, status: 'edited' }
        return context.state
      },
      buildViewNode(context) {
        if (context.state === undefined) return null
        const location = (context.start !== undefined && context.start.location)
          || (context.matches[0] !== undefined && context.matches[0].location)
          || { kind: 'unresolved' }
        return {
          key: context.key,
          kind: 'user-message-actions',
          id: context.id,
          target: 'chat',
          anchorSeq: context.start !== undefined ? context.start.event.seq : context.state.seq,
          location,
          visibility: 'visible',
          data: context.state,
        }
      },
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

    /** One trigger row beside a sent user message. */
    function UserMessageActions(props) {
      const node = props.node
      const t = props.t
      const edit = props.edit
      const remove = props.remove
      const [mode, setMode] = useState('collapsed')
      const [draft, setDraft] = useState(node.data.text)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)

      React.useEffect(() => {
        setDraft(node.data.text)
        setMode('collapsed')
        setError(null)
      }, [node.data.seq, node.data.status])

      async function runEdit() {
        if (edit === undefined) return
        setBusy(true)
        setError(null)
        const result = await edit(node.data.messageId, draft)
        setBusy(false)
        if (!result.ok) setError(result.error || t('editFailed'))
      }

      async function runDelete() {
        if (remove === undefined) return
        setBusy(true)
        setError(null)
        const result = await remove(node.data.messageId)
        setBusy(false)
        if (!result.ok) setError(result.error || t('deleteFailed'))
      }

      const status = node.data.status

      if (status === 'deleted') {
        return h('div', {
          style: { ...rowStyle, opacity: 0.55 },
          'data-edit-send': 'deleted',
        }, h('span', null, t('deletedPlaceholder')))
      }

      if (mode === 'editing') {
        return h('div', { style: rowStyle }, [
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
            noted === null ? null : h('span', { style: { opacity: 0.7 } }, noted),
            error === null ? null : h('span', { style: { color: 'var(--dsw-alias-state-error-primary)' } }, error),
          ]),
        ])
      }

      const children = []
      if (status === 'edited') {
        children.push(h('span', { style: { flex: '0 0 auto', opacity: 0.7 } }, t('editedPlaceholder')))
      }
      if (mode === 'expanded') {
        children.push(
          h('button', {
            type: 'button',
            style: buttonStyle(false),
            disabled: busy,
            onClick: () => { setDraft(node.data.text); setMode('editing') },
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
      return h('div', { style: rowStyle, 'data-edit-send': `${status}/${mode}` }, children)
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'uiConversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'edit-send: dictionaries')
        ctx.effect(() => ctx.uiConversation.events.register(nodeDefinition), 'edit-send: conversation definition')
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
          name: 'conversation.chat.node',
          key: 'user-message-actions',
          locale: NS,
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
        }, UserMessageActions))
      },
    }
  },
})
