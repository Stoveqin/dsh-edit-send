/**
 * Host half of the edit-send bundle.
 *
 * Sent user messages are durable `user/message` events on the Session surface.
 * Editing and deleting them appends a surface replacement over the original
 * node: an edit rewrites the model-visible text and then submits the corrected
 * text as a new turn so the model answers it again; a deletion replaces the
 * question plus its whole reply chain with an empty synthetic context message,
 * so the exchange disappears from model history while the append-only log
 * keeps the original.
 *
 * One operation serves three callers: the `/edituser` and `/deluser` slash
 * commands (typed in the composer or dispatched by the plugin UI) and the
 * `edit_message` agent tool.
 */
import { randomUUID } from 'node:crypto'

export const name = 'edit-send'

/** Services the Host half reads: the tool registry and the command registry. */
export const inject = ['tools', 'commands']

/** Decoded replacement text ceiling (UTF-8 bytes). */
const MAX_TEXT_BYTES = 64 * 1024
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

/** Outcome shared by every caller of the edit operation. */
function editUserMessage(agent, messageId, text) {
  const session = agent.session
  const anchor = findUserMessage(session, messageId)
  if (anchor === undefined) {
    return { ok: false, error: `No sent user message with id ${messageId}` }
  }
  const originalSeq = anchorSeqOf(anchor)
  // The replacement range extends to the surface tail: every exchange below
  // the edited question disappears together with the stale answer, so the new
  // answer follows the corrected question directly.
  const nodes = session.surface.nodes
  const endSeq = nodes.length > 0 ? nodes[nodes.length - 1] : anchor.seq
  replaceUserMessage(session, anchor, endSeq,
    text.trim().length === 0 ? [] : [{ type: 'text', text }],
    { edited: true, originalSeq })
  reanswer(agent, text)
  return { ok: true, originalSeq }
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

/** Submit a re-answer turn that renders as an injected context row, not a new user bubble. */
function reanswer(agent, text) {
  try {
    agent.followup({
      id: randomUUID(),
      role: 'user',
      content: [{ type: 'text', text: `The question above was edited; please answer the corrected version:\n\n${text}` }],
      source: { kind: 'edit-continuation' },
    })
  } catch {
    // A disposed agent cannot start the follow-up; the edit itself stands.
  }
}

/** Validate one command argument pair. */
function parseTarget(rawInput, action) {
  const parts = rawInput.split(/[ \t]+/).filter(part => part.length > 0)
  const messageId = parts[0]
  const usage = `usage: /${action} <messageId>${action === 'edituser' ? ' <base64 text>' : ''}`
  if (messageId === undefined || messageId.length > MAX_MESSAGE_ID_LENGTH) return { error: usage }
  if (action === 'edituser') {
    if (parts.length < 2) return { error: 'usage: /edituser <messageId> <base64 text>' }
    const text = Buffer.from(parts[1], 'base64').toString('utf8')
    if (text.trim().length === 0) return { error: '/edituser text must not be blank' }
    if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
      return { error: `/edituser text exceeds ${MAX_TEXT_BYTES} bytes` }
    }
    return { messageId, text }
  }
  return { messageId }
}

/** Apply one parsed command against the invoking agent's session. */
function applyCommand(invocation, action, rawInput) {
  const parsed = parseTarget(rawInput, action)
  if (parsed.error !== undefined) return { kind: 'error', text: parsed.error }
  if (action === 'edituser') {
    const result = editUserMessage(invocation.agent, parsed.messageId, parsed.text)
    if (!result.ok) return { kind: 'error', text: result.error }
    return { kind: 'success', text: `Sent message ${parsed.messageId} was edited in place; a re-answer follows (original seq ${result.originalSeq}).` }
  }
  const result = deleteUserMessage(invocation.agent, parsed.messageId)
  if (!result.ok) return { kind: 'error', text: result.error }
  return { kind: 'success', text: `Sent message ${parsed.messageId} and its answer were deleted (original seq ${result.originalSeq}).` }
}

/**
 * Register the slash commands and the agent tool.
 * @param ctx - Host loader context.
 */
export function apply(ctx) {
  ctx.effect(() => ctx.commands.register({
    name: 'edituser',
    description: 'Edit an already-sent user message and re-answer it: /edituser <messageId> <base64 text>.',
    handler: (invocation) => applyCommand(invocation, 'edituser', invocation.rawInput),
  }), 'edit-send: /edituser command')

  ctx.effect(() => ctx.commands.register({
    name: 'deluser',
    description: 'Delete an already-sent user message together with its answer: /deluser <messageId>.',
    handler: (invocation) => applyCommand(invocation, 'deluser', invocation.rawInput),
  }), 'edit-send: /deluser command')

  ctx.effect(() => ctx.tools.register({
    name: 'edit_message',
    description: 'Edit or delete an already-sent user message in this Session. '
      + 'Use action "edit" with the replacement text: the question is overwritten in place and every exchange below it disappears, then the model re-answers the corrected question. '
      + 'Use action "delete" to remove the question and its answer from model history together. '
      + 'The original messages stay in the append-only log; only the model-visible surface changes. '
      + 'Find the messageId of a sent user message with session_event_read or session_event_search.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['edit', 'delete'],
        description: 'What to do: "edit" rewrites the message text and re-answers it, "delete" removes the question and its answer from model history.',
      },
      messageId: {
        type: 'string',
        required: true,
        description: 'Stable id of the sent user message to change.',
      },
      text: {
        type: 'string',
        required: false,
        description: 'Replacement text for action "edit"; required and non-blank there, ignored for "delete". For "delete", the question and the answer that followed are removed together.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'action', 'messageId'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
          messageId: { type: 'string' },
          originalSeq: { type: 'integer' },
          error: { type: 'string' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.ok
          ? `Sent message ${value.messageId} ${value.action === 'edit' ? 'edited' : 'deleted'} (original seq ${value.originalSeq}).`
          : value.error,
      }],
    },
    async execute(args, exec) {
      const argsObject = args !== null && typeof args === 'object' ? args : {}
      const action = argsObject.action
      const messageId = typeof argsObject.messageId === 'string' ? argsObject.messageId : ''
      if ((action !== 'edit' && action !== 'delete')
        || messageId.length === 0 || messageId.length > MAX_MESSAGE_ID_LENGTH) {
        return { ok: false, action: String(action), messageId, error: 'edit_message requires action "edit"|"delete" and a non-empty messageId' }
      }
      if (exec.agent === undefined) {
        return { ok: false, action, messageId, error: 'edit_message requires an agent session' }
      }
      if (action === 'edit') {
        const text = typeof argsObject.text === 'string' ? argsObject.text : ''
        if (text.trim().length === 0) {
          return { ok: false, action, messageId, error: 'edit_message requires non-blank text for action "edit"' }
        }
        if (Buffer.byteLength(text, 'utf8') > MAX_TEXT_BYTES) {
          return { ok: false, action, messageId, error: `edit_message text exceeds ${MAX_TEXT_BYTES} bytes` }
        }
        const result = editUserMessage(exec.agent, messageId, text)
        return result.ok
          ? { ok: true, action, messageId, originalSeq: result.originalSeq }
          : { ok: false, action, messageId, error: result.error }
      }
      const result = deleteUserMessage(exec.agent, messageId)
      return result.ok
        ? { ok: true, action, messageId, originalSeq: result.originalSeq }
        : { ok: false, action, messageId, error: result.error }
    },
  }), 'edit-send: edit_message tool')
}
