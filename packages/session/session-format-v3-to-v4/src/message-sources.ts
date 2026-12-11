/** Native source admission preserves unknown attribution and refuses retired plugin wrappers. */

import { SessionFormatError, isSessionFormatJsonObject } from '@deepseek-ai/dsh-session-format'
import type { SessionFormatEvent } from '@deepseek-ai/dsh-session-format'
import { forgedPluginName, mapEventMessages } from './sources.ts'

function source(message: Readonly<Record<string, unknown>>): void {
  const value = message['source']
  if (!isSessionFormatJsonObject(value) || typeof value['kind'] !== 'string' || value['kind'].length === 0) {
    throw new SessionFormatError('format v4 message requires a producer-owned source kind')
  }
  const kind = value['kind']
  if (kind === 'plugin') {
    const plugin = typeof value['plugin'] === 'string' ? ` ${JSON.stringify(value['plugin'])}` : ''
    throw new SessionFormatError(`format v4 message requires a producer-owned source kind; the retired plugin wrapper${plugin} has none`)
  }
  const forged = forgedPluginName(kind)
  if (forged !== undefined) {
    throw new SessionFormatError(
      `format v4 message requires a producer-owned source kind; damaged history: kind ${JSON.stringify(kind)} names plugin ${JSON.stringify(forged)}, which no installed producer owns`,
    )
  }
}

/**
 * Validate producer attribution in every declared durable message slot.
 * @param event - complete native V4 event before Session adoption.
 */
export function assertV4MessageSources(event: SessionFormatEvent): void {
  mapEventMessages(event, (message) => {
    source(message)
    return message
  })
}

/**
 * Refuse retired source syntax even after a malformed recoverable row; leave incomplete messages to decoding.
 * @param row - parsed row whose incomplete values have not been classified by the scanner.
 */
export function assertV4SourceRowAdmission(row: unknown): void {
  if (!isSessionFormatJsonObject(row) || !isSessionFormatJsonObject(row['data'])) return
  const data = row['data']
  let messages: unknown
  if (row['type'] === 'user/message') messages = [data]
  else if (row['type'] === 'system/message' || row['type'] === 'assistant/message' || row['type'] === 'tool/result' || row['type'] === 'developer/message') {
    messages = [data['message']]
  } else if (row['type'] === 'agent/inbox/spliced') messages = data['inserted']
  else if (row['type'] === 'session/title-llm-request') messages = data['messages']
  else messages = []
  if (!Array.isArray(messages)) return
  for (const message of messages) {
    if (!isSessionFormatJsonObject(message)) continue
    const value = message['source']
    if (isSessionFormatJsonObject(value)
      && typeof value['kind'] === 'string'
      && (value['kind'] === 'plugin' || forgedPluginName(value['kind']) !== undefined)) source(message)
  }
}
