/** The shared DeepSeek V4 tokenizer against reference counts from the HuggingFace implementation. */
import { expect, test } from 'vitest'
import { countTokens } from '../src/index.ts'

test('the bundled tokenizer matches the reference DeepSeek V4 counts', () => {
  // Reference values produced by the HuggingFace tokenizers (0.22.2) implementation with the same tokenizer.json.
  const samples: readonly (readonly [string, number])[] = [
    ['Hello!', 2],
    ['你好，世界！', 4],
    ['DeepSeek V4 tokenizer 测试 12345', 12],
    ['const x = await fetch("https://example.com");\n', 11],
    ['🐳🌊 hello 👨‍👩‍👧‍👦', 16],
    ['1234567890 3.14159 2026-10-29', 16],
    ['a   b\n\nc\t\t d', 7],
    ['<｜begin▁of▁sentence｜>hi', 2],
  ]
  for (const [text, expected] of samples) expect(countTokens(text).tokens, text).toBe(expected)
  expect(countTokens('')).toEqual({ tokens: 0, characters: 0, bytes: 0 })
  expect(countTokens('Hello!', { addSpecialTokens: true }).tokens).toBe(3)
})
