/**
 * Client half of the dsh-edit-send bundle.
 *
 * Every completed Turn renders one delete button in the `turnTail` list seat,
 * below the answer. Clicking it asks for confirmation, then:
 *
 *  1. reads that Turn's number from its owner props (no DOM text matching), and
 *  2. dispatches the Host `/deluser #<turn>` command through the remote
 *     command service, which performs the surface replacement.
 *
 * On success the Turn is remembered for this Session in browser storage, and a
 * stylesheet rendered by the composer-dock entry hides that Turn's transcript
 * rows and its mark in the Turn navigation rail. Nothing walks or mutates the
 * React-owned DOM; a re-render cannot fight the hidden state and no failure can
 * blank the application.
 *
 * The Host logs `/deluser` like any slash command, so the transcript also shows
 * its small receipt card ("已删除第 N 轮问答") as confirmation.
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
            // nav > scroller > marks > button[data-index], the Turn rail's own
            // structure; nothing else in the shell matches this shape.
            parts.push(`nav[aria-label] > div > div > button[data-index="${index}"]{display:none!important}`)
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

    const VERSION = '1.3.0'

    /** The plugin context, bound in `apply`; slot components are defined here
     *  at factory scope, so they read it instead of a call-local `ctx`. */
    const runtime = { ctx: null }

    /** One diagnostic line, visible in the transcript and in the console. */
    function note(message, detail) {
      try {
        if (detail === undefined) console.info(`[dsh-edit-send] ${message}`)
        else console.warn(`[dsh-edit-send] ${message}`, detail)
      } catch (error) {
        // Console unavailable.
      }
    }

    /** Run one deletion attempt; resolves to a result object, never throws. */
    async function runDelete(ctx, sessionId, line) {
      // Path 1: the typed Client Remote used by the composer's own command plane.
      const commands = ctx.remote === undefined || ctx.remote === null ? undefined : ctx.remote.commands
      if (commands !== undefined && commands !== null && typeof commands.execute === 'function') {
        note(`dispatching ${line} through remote.commands`)
        const reply = await commands.execute(sessionId, line, [])
        if (reply === null || typeof reply !== 'object' || reply.ok !== true) {
          const failure = reply !== null && typeof reply === 'object' && reply.error !== undefined ? reply.error : undefined
          return { ok: false, error: failure === undefined ? '命令执行失败' : (failure.message || failure.code || '命令执行失败') }
        }
        const result = reply.value === null || typeof reply.value !== 'object' ? undefined : reply.value.result
        if (result === undefined || result === null) return { ok: false, error: '命令没有返回结果' }
        if (result.kind !== 'success') return { ok: false, error: typeof result.text === 'string' && result.text !== '' ? result.text : '删除失败' }
        return { ok: true }
      }
      // Path 2: the session face's own command verb (what the shipped settings
      // use), for a page where the commands namespace is not mounted.
      const binding = ctx.sessions === undefined || typeof ctx.sessions.binding !== 'function'
        ? undefined
        : ctx.sessions.binding(sessionId)
      const live = binding === undefined || binding === null ? undefined : binding.session
      if (live !== undefined && live !== null && typeof live.command === 'function') {
        note(`dispatching ${line} through session.command`)
        const reply = await live.command(line)
        if (reply === null || typeof reply !== 'object' || reply.ok !== true) {
          const failure = reply !== null && typeof reply === 'object' && reply.error !== undefined ? reply.error : undefined
          return { ok: false, error: failure === undefined ? '会话命令执行失败' : (failure.message || failure.code || '会话命令执行失败') }
        }
        if (reply.value === null || typeof reply.value !== 'object' || reply.value.matched !== true) {
          return { ok: false, error: '宿主没有登记 /deluser 命令' }
        }
        return { ok: true }
      }
      return { ok: false, error: '删除命令不可用：客户端没有 commands 也没有 sessions 服务' }
    }

    /** Await one attempt, but never longer than `ms`. */
    function withTimeout(attempt, ms) {
      let timer
      const deadline = new Promise((resolve) => {
        timer = setTimeout(() => { resolve({ ok: false, error: '宿主 15 秒内没有响应' }) }, ms)
      })
      return Promise.race([attempt, deadline]).then((value) => {
        clearTimeout(timer)
        return value
      }, (caught) => {
        clearTimeout(timer)
        return { ok: false, error: String(caught) }
      })
    }

    function DeleteTail(props) {
      const [confirming, setConfirming] = React.useState(false)
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState('')
      useDeletedVersion()
      const sessionId = typeof props.sessionId === 'string' ? props.sessionId : null
      const turn = turnNumberOf(props.turn)
      const turnKeyText = typeof turn === 'number' ? `#${turn}` : `未知轮次(${String(props.turn)})`

      const deleted = sessionId !== null && typeof turn === 'number'
        && deletedTurns(sessionId).has(turn)
      if (deleted) return null

      async function doDelete() {
        if (busy) return
        if (sessionId === null) {
          note('cannot delete: the slot carries no sessionId')
          setError(label(props.t, 'missingContext', '无法定位这条问答（没有会话 id）'))
          return
        }
        if (typeof turn !== 'number') {
          note('cannot delete: the Turn owner prop is not a turn number', props.turn)
          setError(label(props.t, 'missingContext', '无法定位这条问答（没有轮次号）'))
          return
        }
        note(`trying to delete turn ${turn} of ${sessionId}`)
        setBusy(true)
        setError('')
        const line = `/deluser #${turn}`
        const host = runtime.ctx
        if (host === null) {
          setBusy(false)
          setError(label(props.t, 'unavailable', '删除命令不可用（插件尚未就绪）'))
          return
        }
        const outcome = await withTimeout(runDelete(host, sessionId, line), 15000)
        setBusy(false)
        if (outcome !== null && outcome.ok === true) {
          note(`deleted turn ${turn}`)
          markDeleted(sessionId, turn)
          setConfirming(false)
          return
        }
        const reason = outcome === null || outcome.error === undefined ? '未知错误' : String(outcome.error)
        note(`delete failed: ${reason}`)
        setError(`${label(props.t, 'failed', '删除失败')}：${reason}`)
      }

      if (confirming) {
        return h('div', { style: rowStyle, 'data-edit-send': 'confirm' }, [
          h('button', {
            key: 'confirm',
            type: 'button',
            style: dangerButton,
            title: `dsh-edit-send ${VERSION} · ${turnKeyText}`,
            disabled: busy,
            onClick: () => { void doDelete() },
          }, busy ? label(props.t, 'deleting', '删除中…') : label(props.t, 'confirm', '确认删除')),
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

      return h('div', { style: rowStyle, 'data-edit-send': 'idle' }, [
        h('button', {
          key: 'trigger',
          type: 'button',
          style: baseButton,
          title: `dsh-edit-send ${VERSION} · ${turnKeyText}`,
          onClick: () => { setError(''); setConfirming(true) },
        }, label(props.t, 'trigger', '删除此问答')),
        error === '' ? null : h('span', { key: 'error', style: errorText }, error),
      ])
    }

    /* ------------------------------------------------------------------ *
     * Plugin body
     * ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'locale', 'remote', 'remote.commands', 'sessions'],
      apply(ctx) {
        runtime.ctx = ctx
        note(`client ${VERSION} active`)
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
              deleting: '删除中…',
              missingContext: '无法定位这条问答',
              unavailable: '删除命令不可用',
              failed: '删除失败',
            },
            en: {
              trigger: 'Delete this Q&A',
              confirm: 'Confirm delete',
              cancel: 'Cancel',
              deleting: 'Deleting…',
              missingContext: 'Could not locate this Q&A',
              unavailable: 'Delete command is unavailable',
              failed: 'Delete failed',
            },
          }), 'edit-send: dictionaries')
        } catch (error) {
          // Dictionaries are optional: labels have fallbacks.
        }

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
