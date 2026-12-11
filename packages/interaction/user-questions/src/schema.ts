/**
 * The wire schema of the ask-user tool, shared by the Host tool and the
 * workspace-aware variant that wraps it.
 *
 * `ask_user_question` and `ask_user_question_plus` send the same request to the
 * host's user-questions service, so both definitions read the parameters and
 * answer schema from here instead of each carrying a copy. The variant adds
 * `forwardedTo` to the output on its own.
 * @module @deepseek-ai/dsh-user-questions/schema
 */

import type { ObjectValueSchemaSpec, ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'

/** Parameters of the ask-user tool: the questions the model asks the person. */
export const askUserQuestionParameters = {
  questions: {
    type: 'array',
    required: true,
    description: 'Questions to ask the user before continuing.',
    items: {
      type: 'object',
      additionalProperties: true,
      properties: {
        id: { type: 'string', required: true, description: 'Stable id for this question; echoed in the answer.' },
        question: { type: 'string', required: true, description: 'The specific question to ask the user.' },
        header: {
          type: 'string',
          description: 'Optional short heading for the question, such as "Confirm" or "Choose Mode".',
        },
        options: {
          type: 'array',
          description: 'Optional choices to show the user. If you recommend one, put it first and append "(Recommended)" to that label.',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              label: { type: 'string', required: true, description: 'Short user-facing option label.' },
              description: { type: 'string', description: 'One sentence explaining the tradeoff or impact.' },
            },
          },
        },
        multi_select: {
          type: 'boolean',
          description: 'Whether the user may select more than one option. Defaults to false.',
        },
      },
    },
  },
} as const satisfies ParameterSchemaSpec

/** Output schema shared by the ask-user tool and its workspace variant: the answers, keyed by question. */
export const askUserQuestionOutputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answers: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', required: true },
          selected: { type: 'array', required: true, items: { type: 'string' } },
          custom: { type: 'string' },
        },
      },
    },
  },
} as const satisfies ObjectValueSchemaSpec
