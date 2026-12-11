import { describe, expect, it } from 'vitest'
import { askUserQuestionOutputSchema, askUserQuestionParameters } from '../src/schema.ts'

describe('ask-user schema', () => {
  it('describes the questions the model asks', () => {
    const questions = askUserQuestionParameters.questions
    expect(questions.type).toBe('array')
    expect(questions.required).toBe(true)
    expect(Object.keys(questions.items.properties).sort())
      .toEqual(['header', 'id', 'multi_select', 'options', 'question'])
  })

  it('describes the answers the host service returns', () => {
    const answers = askUserQuestionOutputSchema.properties.answers
    expect(answers.required).toBe(true)
    expect(Object.keys(answers.items.properties).sort()).toEqual(['custom', 'id', 'selected'])
  })
})
