/**
 * Client half of the dsh-edit-send bundle.
 *
 * Every completed Turn renders one delete button in the `turnTail` list seat,
 * below the answer. Clicking it asks for confirmation, then:
 *
 *  1. resolves that Turn's question id from the Chat node store (no DOM text
 *     matching), and
 *  2. dispatches the Host `/deluser <messageId>` command through the remote
 *     command service, which performs the surface replacement.
 *
 * On success the Turn is remembered for this Session in browser storage, and a
 * stylesheet rendered by the composer-dock entry hides that Turn's transcript
 * rows and its mark in the Turn navigation rail. Nothing walks or mutates the
 * React-owned DOM; a re-render cannot fight the hidden state and no failure can
 * blank the application.
 */
window.__ModuleLoader__.load({
  id: 'dsh-edit-send',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Per-Session deleted Turn list; excludes the legacy state key format. */
    const TURN_KEY_PREFIX = 'dsh-edit-send:turn:'
    /** The old client stored replaced message texts under this prefix. */
    const LEGACY_KEY_PREFIX = 'dsh-edit-send:'

    /* ------------------------------------------------------------------ *
     * Small in-memory store shared by both slot entries
     * ------------------------------------------------------------------ */

    const turnCache = new Map()
    const listeners = new Set()
    let version = 0

    function subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }

    function getVersion() {
      return version
    }

    function notify() {
      version += 1
      for (const listener of listeners) {
        try {
          listener()
        } catch (error) {
          // One listener must never break the others.
        }
      }
    }

    function storage() {
      try {
        return typeof localStorage === 'undefined' ? null : localStorage
      } catch (error) {
        return null
      }
    }

    function turnKey(sessionId) {
      return TURN_KEY_PREFIX + sessionId
    }

    /** Deleted Turn numbers of one Session, loaded once from browser storage. */
    function deletedTurns(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return new Set()
      let turns = turnCache.get(sessionId)
      if (turns !== undefined) return turns
      turns = new Set()
      const store = storage()
      if (store !== null) {
        try {
          const raw = store.getItem(turnKey(sessionId))
          const parsed = raw === null ? null : JSON.parse(raw)
          if (Array.isArray(parsed)) {
            for (const value of parsed) {
              if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) turns.add(value)
            }
          }
        } catch (error) {
          // Corrupt or unavailable storage: start empty.
        }
      }
      turnCache.set(sessionId, turns)
      return turns
    }

    function markDeleted(sessionId, turn) {
      if (typeof sessionId !== 'string' || sessionId === '') return
      if (!Number.isSafeInteger(turn) || turn <= 0) return
      const turns = deletedTurns(sessionId)
      if (turns.has(turn)) return
      turns.add(turn)
      const store = storage()
      if (store !== null) {
        try {
          store.setItem(turnKey(sessionId), JSON.stringify([...turns].sort((left, right) => left - right)))
        } catch (error) {
          // Storage full or unavailable: the hide still applies this session.
        }
      }
      notify()
    }

    /** Drop the old client's persisted DOM-hiding state so it cannot re-hide rows. */
    function clearLegacyState() {
      const store = storage()
      if (store === null) return
      try {
        const doomed = []
        const length = typeof store.length === 'number' ? store.length : 0
        for (let index = 0; index < length; index += 1) {
          const key = store.key(index)
          if (key === null) continue
          if (!key.startsWith(LEGACY_KEY_PREFIX)) continue
          if (key.startsWith(TURN_KEY_PREFIX)) continue
          doomed.push(key)
        }
        for (const key of doomed) store.removeItem(key)
      } catch (error) {
        // Storage unavailable: nothing to clean.
      }
    }

    /* ------------------------------------------------------------------ *
     * Hooks
     * ------------------------------------------------------------------ */

    const useDeletedVersion = typeof React.useSyncExternalStore === 'function'
      ? function useDeletedVersion() {
        return React.useSyncExternalStore(subscribe, getVersion, getVersion)
      }
      : function useDeletedVersion() {
        const [, force] = React.useState(0)
        React.useEffect(() => subscribe(() => { force(value => value + 1) }), [])
        return getVersion()
      }

    /** TurnLocation → its numeric Turn, tolerating a bare number or TurnRef. */
    function turnNumberOf(turn) {
      if (typeof turn === 'number') return turn
      if (turn === null || typeof turn !== 'object') return undefined
      if (typeof turn.turn === 'number') return turn.turn
      const inner = turn.turn
      if (inner !== null && typeof inner === 'object' && typeof inner.turn === 'number') return inner.turn
      return undefined
    }

    /** Locale lookup with a guaranteed fallback label. */
    function label(t, key, fallback) {
      try {
        const value = typeof t === 'function' ? t(key) : null
        return typeof value === 'string' && value !== '' && value !== key ? value : fallback
      } catch (error) {
        return fallback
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

    const errorText = { color: 'var(--dsw-alias-state-error-primary)' }

    /* ------------------------------------------------------------------ *
     * Turn rail ladder (same two sources the shipped rail merges)
     * ------------------------------------------------------------------ */

    function railTurns(navItems, outline) {
      const turns = new Set()
      if (Array.isArray(navItems)) {
        for (const item of navItems) {
          if (item !== null && typeof item === 'object' && Number.isSafeInteger(item.turn)) turns.add(item.turn)
        }
      }
      if (Array.isArray(outline)) {
        for (const entry of outline) {
          if (entry !== null && typeof entry === 'object' && Number.isSafeInteger(entry.turn)) turns.add(entry.turn)
        }
      }
      return [...turns].sort((left, right) => left - right)
    }

    /* ------------------------------------------------------------------ *
     * Composer-dock entry: one stylesheet per Session, no DOM surgery
     * ------------------------------------------------------------------ */

    function HideRules(props) {
      const revision = useDeletedVersion()
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : null
      const navItems = props.useChat((snapshot) => {
        const navigation = snapshot === null || typeof snapshot !== 'object' ? undefined : snapshot.navigation
        return navigation !== undefined && typeof navigation.items === 'function'
          ? navigation.items()
          : undefined
      })
      const outline = props.useProjection('turnOutline')
      const rules = React.useMemo(() => {
        if (sessionId === null) return ''
        const turns = deletedTurns(sessionId)
        if (turns.size === 0) return ''
        const ladder = railTurns(navItems, outline)
        const parts = []
        for (const turn of turns) {
          parts.push(`[data-chat-turn="${turn}"]{display:none!important}`)
          const index = ladder.indexOf(turn)
          if (index !== -1) {
            parts.push(`nav[aria-label] button[data-index="${index}"]{display:none!important}`)
          }
        }
        return parts.join('\n')
        // `revision` is the change signal of the module store.
      }, [revision, sessionId, navItems, outline])
      if (rules === '') return null
      return h('style', { 'data-dsh-edit-send': 'hide-rules' }, rules)
    }

    /* ------------------------------------------------------------------ *
     * Turn-tail entry: the delete button below a completed answer
     * ------------------------------------------------------------------ */

    function DeleteTail(props) {
      const [confirming, setConfirming] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      useDeletedVersion()
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : null
      const turn = turnNumberOf(props.turn)

      const deleted = sessionId !== null && typeof turn === 'number'
        && deletedTurns(sessionId).has(turn)
      if (deleted) return null

      async function doDelete() {
        if (busy) return
        if (sessionId === null || typeof turn !== 'number') {
          setError(label(props.t, 'missingContext', '无法定位这条问答'))
          return
        }
        const remote = ctx.remote
        const commands = remote === null || remote === undefined ? undefined : remote.commands
        if (commands === undefined || commands === null || typeof commands.execute !== 'function') {
          setError(label(props.t, 'unavailable', '删除命令不可用'))
          return
        }
        setBusy(true)
        setError('')
        try {
          const reply = await commands.execute(sessionId, `/deluser #${turn}`, [])
          if (reply === null || typeof reply !== 'object' || reply.ok !== true) {
            const detail = reply !== null && typeof reply === 'object' && reply.error !== undefined
              ? reply.error.message || reply.error.code
              : ''
            setError(detail === '' ? label(props.t, 'failed', '删除失败') : `${label(props.t, 'failed', '删除失败')}：${detail}`)
          } else {
            const result = reply.value === null || typeof reply.value !== 'object' ? undefined : reply.value.result
            if (result === undefined || result === null || result.kind !== 'success') {
              setError((result !== undefined && result !== null && typeof result.text === 'string' && result.text !== '')
                ? result.text
                : label(props.t, 'failed', '删除失败'))
            } else {
              markDeleted(sessionId, turn)
              setConfirming(false)
            }
          }
        } catch (caught) {
          setError(`${label(props.t, 'failed', '删除失败')}：${String(caught)}`)
        }
        setBusy(false)
      }

      if (confirming) {
        return h('div', { style: rowStyle, 'data-edit-send': 'confirm' }, [
          h('button', {
            key: 'confirm',
            type: 'button',
            style: dangerButton,
            disabled: busy,
            onClick: () => { void doDelete() },
          }, label(props.t, 'confirm', '确认删除')),
          h('button', {
            key: 'cancel',
            type: 'button',
            style: baseButton,
            disabled: busy,
            onClick: () => { setError(''); setConfirming(false) },
          }, label(props.t, 'cancel', '取消')),
          error === '' ? null : h('span', { key: 'error', style: errorText }, error),
        ])
      }

      return h('div', { style: rowStyle, 'data-edit-send': 'idle' },
        h('button', {
          type: 'button',
          style: baseButton,
          disabled: busy,
          onClick: () => { setError(''); setConfirming(true) },
        }, label(props.t, 'trigger', '删除此问答')))
    }

    /* ------------------------------------------------------------------ *
     * Plugin body
     * ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands'],
      apply(ctx) {
        try {
          clearLegacyState()
        } catch (error) {
          // Cleanup is best-effort.
        }

        try {
          ctx.effect(() => ctx.locale.register('editSendDelete', {
            zh: {
              trigger: '删除此问答',
              confirm: '确认删除',
              cancel: '取消',
              missingContext: '无法定位这条问答',
              missingMessage: '没有找到这条提问，可能已被删除',
              unavailable: '删除命令不可用',
              failed: '删除失败',
            },
            en: {
              trigger: 'Delete this Q&A',
              confirm: 'Confirm delete',
              cancel: 'Cancel',
              missingContext: 'Could not locate this Q&A',
              missingMessage: 'This question was not found; it may already be deleted',
              unavailable: 'Delete command is unavailable',
              failed: 'Delete failed',
            },
          }), 'edit-send: dictionaries')
        } catch (error) {
          // Dictionaries are optional: labels have fallbacks.
        }

        // Our own `/deluser` receipt row carries no useful transcript content:
        // the keyed seat replaces it with nothing.
        ctx.slots.inject('conversation.chat.commandview', () => ctx.slots.register({
          name: 'conversation.chat.commandview',
          key: 'deluser',
        }, () => null))

        // A list seat rendered under every composer keeps the hide rules alive
        // without mutating React-owned rows.
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'dsh-edit-send-hide-rules',
          order: 1000,
          locale: 'editSendDelete',
        }, HideRules))

        // A list seat: coexists with other Turn-tail entries (deliverables,
        // plans, action cards) instead of electing one chain occupant.
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'dsh-edit-send-delete-v2',
          order: 10,
          locale: 'editSendDelete',
        }, DeleteTail))
      },
    }
  },
})
