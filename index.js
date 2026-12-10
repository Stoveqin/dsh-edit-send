/**
 * Host half of the dsh-edit-send bundle.
 *
 * One Q&A is one Turn. The Host records a deletion as a single *empty*
 * `system/message` surface replacement that shadows the Turn's whole
 * model-visible range:
 *
 *  - the range starts at that Turn's first surface node (never surface node 0,
 *    which holds the system prompt);
 *  - it ends at the last surface node before the next Turn begins;
 *  - `sourceEventSeqs` names every shadowed node, as the surface contract
 *    requires;
 *  - an empty system message derives to no LLM message at all, so the Turn
 *    disappears from model history while the system prompt stays intact.
 *
 * The append-only log keeps every original event, and no other Turn is touched.
 *
 * Two callers share this operation: `/deluser <#turn|messageId>`, which the
 * Client delete button dispatches, and the `delete_message` agent tool.
 */
export const name = 'edit-send'

/** Services the Host half reads: the tool registry and the command registry. */
export const inject = ['tools', 'commands']

/** Message id length ceiling. */
const MAX_MESSAGE_ID_LENGTH = 128

/** Turn-number argument spelling used by the Client: `#<turn>`. */
const TURN_ARGUMENT = /^#(\d{1,6})$/u

/** Whether an event is a message-producing surface event appended at its own position. */
function isAppendSurface(event) {
  return event.surfaceOp === 'append'
}

/** Turn numbers in ascending order with their `turn/start` sequence. */
function turnStarts(events) {
  const starts = []
  for (const event of events) {
    if (event.type === 'turn/start') starts.push({ turn: event.data.turn, seq: event.seq })
  }
  return starts
}

/** The turn owning an event position, from the latest preceding `turn/start`. */
function turnAt(events, seq) {
  let turn = 0
  for (const event of events) {
    if (event.type !== 'turn/start') continue
    if (event.seq <= seq && event.data.turn > turn) turn = event.data.turn
  }
  return turn
}

/** The `turn/start` sequence of one Turn, or undefined when the log has no such Turn. */
function startOf(events, turn) {
  for (const event of events) {
    if (event.type === 'turn/start' && event.data.turn === turn) return event.seq
  }
  return undefined
}

/** The `turn/start` sequence of the next Turn after one Turn, or Infinity. */
function nextStartOf(events, turn) {
  let next = Infinity
  for (const event of events) {
    if (event.type !== 'turn/start') continue
    if (event.data.turn > turn && event.seq < next) next = event.seq
  }
  return next
}

/**
 * Whether a surface node carries no model content: an empty system message
 * appended as a replacement, which derives no LLM message at all.
 * @param events - committed events.
 * @param seq - surface node sequence.
 */
function isEmptySurfaceNode(events, seq) {
  const event = events[seq]
  return event !== undefined
    && event.type === 'system/message'
    && event.surfaceOp !== 'append'
    && Array.isArray(event.data.message.content)
    && event.data.message.content.length === 0
}

/**
 * The inclusive current-surface range occupied by one Turn.
 * @param session - live Session.
 * @param events - its committed events.
 * @param turn - Turn number.
 * @returns the range, or an error for a Turn that is not deletable.
 */
function turnRange(session, events, turn) {
  const start = startOf(events, turn)
  if (start === undefined) return { error: `没有找到第 ${turn} 轮` }
  const limit = nextStartOf(events, turn)
  const nodes = session.surface.nodes
  let startIndex = -1
  let endIndex = -1
  for (let index = 0; index < nodes.length; index += 1) {
    const seq = nodes[index]
    if (seq < start || seq >= limit) continue
    if (startIndex === -1) startIndex = index
    endIndex = index
  }
  if (startIndex === -1) {
    return { error: `第 ${turn} 轮已经从模型历史中删除了` }
  }
  // Surface node 0 holds the system prompt: a replacement covering it must be a
  // system/message over exactly that node, so it is never part of a deleted Q&A.
  if (startIndex === 0) {
    const head = events[nodes[0]]
    if (head !== undefined && head.type === 'system/message') {
      if (endIndex === 0) return { error: `第 ${turn} 轮没有可删除的问答` }
      startIndex = 1
    }
  }
  const shadowed = nodes.slice(startIndex, endIndex + 1).slice()
  if (shadowed.every(seq => isEmptySurfaceNode(events, seq))) {
    return { error: `第 ${turn} 轮已经不在模型历史里了` }
  }
  return {
    startSeq: shadowed[0],
    endSeq: shadowed[shadowed.length - 1],
    shadowed,
    turn,
  }
}

/** Find the newest append-origin human question carrying one message id. */
function questionById(events, messageId) {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.type !== 'user/message' || !isAppendSurface(event)) continue
    const source = event.data.source
    if (source === null || typeof source !== 'object' || source.kind !== 'user') continue
    if (String(event.data.id) === messageId) return event
  }
  return undefined
}

/** Append-one counter keeping synthetic message ids unique inside this process. */
let deletedSeq = 0

/** The empty system message that records the deletion without adding history. */
function deletionMarker() {
  deletedSeq += 1
  return {
    id: `dsh-edit-send-deleted-${Date.now().toString(36)}-${deletedSeq}`,
    role: 'system',
    content: [],
    source: { kind: 'system-prompt' },
  }
}

/**
 * Delete one Turn from model history.
 * @param agent - live agent owning the session.
 * @param target - `{ turn }` or `{ messageId }`.
 * @returns success facts, or an error message.
 */
function deleteTurn(agent, target) {
  if (agent.status === 'running') {
    return { ok: false, error: '请等当前回答结束后再删除' }
  }
  const session = agent.session
  const events = session.snapshotEvents()
  let turn = typeof target.turn === 'number' ? target.turn : undefined
  if (turn === undefined) {
    const question = questionById(events, target.messageId)
    if (question === undefined) {
      return { ok: false, error: `没有找到 id 为 ${target.messageId} 的已发送提问` }
    }
    turn = turnAt(events, question.seq)
  }
  const range = turnRange(session, events, turn)
  if (range.error !== undefined) return { ok: false, error: range.error }
  try {
    session.append('system/message', {
      turn: range.turn,
      step: 1,
      message: deletionMarker(),
    }, {
      surfaceOp: { op: 'replace', startSeq: range.startSeq, endSeq: range.endSeq },
      sourceEventSeqs: range.shadowed,
    })
  } catch (error) {
    return { ok: false, error: `删除失败：${error instanceof Error ? error.message : String(error)}` }
  }
  return { ok: true, turn: range.turn, originalSeq: range.startSeq }
}

/**
 * Parse `/deluser` input: `#<turn>` or one message id.
 * @param rawInput - text following the command name.
 * @returns the parsed target, or a usage error.
 */
function parseTarget(rawInput) {
  const parts = rawInput.split(/[ \t]+/).filter(part => part.length > 0)
  const value = parts[0]
  if (value === undefined) return { error: '用法：/deluser <#轮次 | messageId>' }
  const turn = TURN_ARGUMENT.exec(value)
  if (turn !== null) {
    const parsed = Number(turn[1])
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      return { error: '用法：/deluser <#轮次 | messageId>' }
    }
    return { turn: parsed }
  }
  if (value.length > MAX_MESSAGE_ID_LENGTH) {
    return { error: '用法：/deluser <#轮次 | messageId>' }
  }
  return { messageId: value }
}

/** Apply one parsed command against the invoking agent's session. */
function applyCommand(invocation, rawInput) {
  const parsed = parseTarget(rawInput)
  if (parsed.error !== undefined) return { kind: 'error', text: parsed.error }
  const result = deleteTurn(invocation.agent, parsed)
  if (!result.ok) return { kind: 'error', text: result.error }
  return { kind: 'success', text: `已删除第 ${result.turn} 轮问答` }
}

/**
 * Register the slash command and the agent tool.
 * @param ctx - Host loader context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.commands.register({
    name: 'deluser',
    description: '删除一轮已发送的问答（提问连同回答）：/deluser #<轮次> 或 /deluser <messageId>。只影响这一轮。',
    handler: (invocation) => applyCommand(invocation, invocation.rawInput),
  }), 'edit-send: /deluser command')

  ctx.effect(() => ctx.tools.register({
    name: 'delete_message',
    description: 'Delete one already-sent Q&A turn from model history, either by its Turn number or by the '
      + 'message id of the sent user question. Only the targeted turn disappears; other exchanges stay '
      + 'untouched. The original events stay in the append-only log. '
      + 'Find the messageId of a sent user message with session_event_read or session_event_search.',
    parameters: {
      type: 'object',
      properties: {
        messageId: {
          type: 'string',
          description: 'Stable id of the sent user question to delete. Provide this or `turn`.',
        },
        turn: {
          type: 'integer',
          description: 'Turn number to delete. Provide this or `messageId`.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok'],
        properties: {
          ok: { type: 'boolean' },
          messageId: { type: 'string' },
          turn: { type: 'integer' },
          originalSeq: { type: 'integer' },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Deleted turn ${value.turn}${value.messageId === undefined ? '' : ` (question ${value.messageId})`}.`
          : value.error,
      }],
    },
    async execute(args, exec) {
      const argsObject = args !== null && typeof args === 'object' ? args : {}
      const messageId = typeof argsObject.messageId === 'string' ? argsObject.messageId : ''
      const turn = typeof argsObject.turn === 'number' && Number.isSafeInteger(argsObject.turn) && argsObject.turn > 0
        ? argsObject.turn
        : undefined
      if (messageId === '' && turn === undefined) {
        return { ok: false, error: 'delete_message requires a non-empty messageId or a turn number' }
      }
      if (messageId.length > MAX_MESSAGE_ID_LENGTH) {
        return { ok: false, error: 'delete_message messageId is too long' }
      }
      if (exec.agent === undefined) {
        return { ok: false, error: 'delete_message requires an agent session' }
      }
      const result = deleteTurn(exec.agent, messageId === '' ? { turn } : { messageId })
      return result.ok
        ? {
          ok: true,
          ...messageId === '' ? {} : { messageId },
          turn: result.turn,
          originalSeq: result.originalSeq,
        }
        : { ok: false, ...messageId === '' ? {} : { messageId }, error: result.error }    },
  }), 'edit-send: delete_message tool')
}
