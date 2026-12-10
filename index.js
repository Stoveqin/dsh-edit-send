/**
 * Host half of the edit-send bundle.
 *
 * Sent user messages are durable `user/message` events on the Session surface.
 * Deleting them appends a surface replacement over the question plus its whole
 * reply chain (the answer and any tool results), so the exchange disappears
 * from model history while the append-only log keeps the original.
 *
 * One operation serves three callers: the `/deluser` slash command (typed in
 * the composer or dispatched by the plugin UI) and the `delete_message` agent
 * tool.
 */
export const name = 'edit-send'

/** Services the Host half reads: the tool registry and the command registry. */
export const inject = ['tools', 'commands']

/** Message id length ceiling. */
const MAX_MESSAGE_ID_LENGTH = 128

/** Whether an event is a user-sent user message a human sent. */
function isUserMessage(event) {
  return event.type === 'user/message'
    && event.data !== null
    && typeof event.data === 'object'
    && event.data.source !== null
    && typeof event.data.source === 'object'
    && event.data.source.kind === 'user'
}

/** Find the newest user-sent message carrying one message id. */
function findUserMessage(session, messageId) {
  const events = session.snapshotEvents()
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (isUserMessage(event) && event.data.id === messageId) return event
  }
  return undefined
}

/** The seq this message's current surface node occupies. */
function anchorSeqOf(event) {
  return event.seq
}

/** Replace a surface range with one new durable user message. */
function replaceUserMessage(session, anchor, endSeq, content, marker) {
  const nodes = session.surface.nodes
  const startIndex = nodes.indexOf(anchor.seq)
  const endIndex = Math.max(startIndex, nodes.indexOf(endSeq))
  const shadowed = nodes.slice(startIndex, endIndex + 1)
  session.append('user/message', {
    id: anchor.data.id,
    role: 'user',
    content,
    source: { kind: 'user', ...marker },
  }, {
    surfaceOp: { op: 'replace', startSeq: anchor.seq, endSeq },
    sourceEventSeqs: shadowed,
  })
}

/**
 * Find the surface node that ends the reply chain following one message:
 * everything up to the next human-sent user message, or the surface tail
 * when the message is the last one.
 */
function replyChainEnd(session, anchor) {
  const nodes = session.surface.nodes
  const index = nodes.indexOf(anchor.seq)
  if (index === -1 || index + 1 >= nodes.length) return anchor.seq
  const bySeq = new Map()
  for (const event of session.snapshotEvents()) bySeq.set(event.seq, event)
  for (let i = index + 1; i < nodes.length; i += 1) {
    const event = bySeq.get(nodes[i])
    if (event !== undefined && isUserMessage(event)
      && event.surfaceOp === 'append') {
      return nodes[i - 1] ?? anchor.seq
    }
  }
  return nodes[nodes.length - 1] ?? anchor.seq
}

/**
 * Outcome shared by every caller of the delete operation: the replacement
 * range extends over the whole reply chain (the answer and any tool results
 * in between), so the question and the answer disappear from model history
 * together, up to the next human-sent question.
 */
function deleteUserMessage(agent, messageId) {
  const session = agent.session
  const anchor = findUserMessage(session, messageId)
  if (anchor === undefined) {
    return { ok: false, error: `No sent user message with id ${messageId}` }
  }
  const originalSeq = anchorSeqOf(anchor)
  const endSeq = replyChainEnd(session, anchor)
  replaceUserMessage(session, anchor, endSeq, [], { deleted: true, originalSeq })
  return { ok: true, originalSeq }
}

/** Validate the /deluser argument pair. */
function parseTarget(rawInput) {
  const parts = rawInput.split(/[ \t]+/).filter(part => part.length > 0)
  const messageId = parts[0]
  if (messageId === undefined || messageId.length > MAX_MESSAGE_ID_LENGTH) {
    return { error: 'usage: /deluser <messageId>' }
  }
  return { messageId }
}

/** Apply one parsed command against the invoking agent's session. */
function applyCommand(invocation, rawInput) {
  const parsed = parseTarget(rawInput)
  if (parsed.error !== undefined) return { kind: 'error', text: parsed.error }
  const result = deleteUserMessage(invocation.agent, parsed.messageId)
  if (!result.ok) return { kind: 'error', text: result.error }
  return { kind: 'success' }
}

/**
 * Register the slash command and the agent tool.
 * @param ctx - Host loader context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.commands.register({
    name: 'deluser',
    description: 'Delete an already-sent user message together with its answer: /deluser <messageId>.',
    handler: (invocation) => applyCommand(invocation, invocation.rawInput),
  }), 'edit-send: /deluser command')

  ctx.effect(() => ctx.tools.register({
    name: 'delete_message',
    description: 'Delete an already-sent user question together with its answer from model history. '
      + 'Only the targeted Q&A disappears; other exchanges stay untouched. '
      + 'The original events stay in the append-only log. '
      + 'Find the messageId of a sent user message with session_event_read or session_event_search.',
    parameters: {
      messageId: {
        type: 'string',
        required: true,
        description: 'Stable id of the sent user question to delete.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'messageId'],
        properties: {
          ok: { type: 'boolean' },
          messageId: { type: 'string' },
          originalSeq: { type: 'integer' },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Deleted message ${value.messageId} (original seq ${value.originalSeq}).`
          : value.error,
      }],
    },
    async execute(args, exec) {
      const argsObject = args !== null && typeof args === 'object' ? args : {}
      const messageId = typeof argsObject.messageId === 'string' ? argsObject.messageId : ''
      if (messageId.length === 0 || messageId.length > MAX_MESSAGE_ID_LENGTH) {
        return { ok: false, messageId, error: 'delete_message requires a non-empty messageId' }
      }
      if (exec.agent === undefined) {
        return { ok: false, messageId, error: 'delete_message requires an agent session' }
      }
      const result = deleteUserMessage(exec.agent, messageId)
      return result.ok
        ? { ok: true, messageId, originalSeq: result.originalSeq }
        : { ok: false, messageId, error: result.error }
    },
  }), 'edit-send: delete_message tool')
}
