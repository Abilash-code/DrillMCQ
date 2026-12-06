import { describe, expect, it } from 'vitest'
import type { QuizQuestion } from '../types/quiz'
import {
  buildShareUrl,
  createShareFileContent,
  createShareToken,
  extractShareToken,
  MAX_SHARE_TOKEN_CHARS,
  parseShareFileContent,
  parseShareToken,
  unlockShareFileEnvelope,
  unlockShareToken,
} from './share'

const sampleQuestions: QuizQuestion[] = [
  {
    id: 1,
    question: 'Capital of France?',
    options: ['Paris', 'Rome', 'Berlin'],
    correctAnswers: ['Paris'],
    explanation: 'Paris is the capital city of France.',
    category: 'Geography',
    difficulty: 'easy',
  },
  {
    id: 2,
    question: 'Which are operating systems?',
    options: ['Windows', 'Python', 'Linux', 'Java'],
    correctAnswers: ['Windows', 'Linux'],
    category: 'Computing',
  },
]

describe('secure quiz sharing tokens', () => {
  it('round-trips an open share token and verifies integrity', async () => {
    const token = await createShareToken('General Trivia', sampleQuestions)
    expect(token.startsWith('v1o.')).toBe(true)

    const url = buildShareUrl(token, 'https://example.github.io/DrillMCQ/')
    expect(url).toContain('#share=v1o.')
    expect(extractShareToken(url)).toBe(token)

    const parsed = await parseShareToken(token)
    expect(parsed.ok).toBe(true)
    if (parsed.ok && parsed.status === 'ready') {
      expect(parsed.encrypted).toBe(false)
      expect(parsed.payload.name).toBe('General Trivia')
      expect(parsed.payload.questions).toEqual(sampleQuestions)
    } else {
      throw new Error('Expected ready open payload')
    }
  })

  it('detects truncated or tampered open share tokens', async () => {
    const token = await createShareToken('General Trivia', sampleQuestions)
    const truncated = token.slice(0, -6)
    const parsed = await parseShareToken(truncated)
    expect(parsed.ok).toBe(false)
  })

  it('encrypts with AES-GCM and requires the exact passphrase to unlock', async () => {
    const token = await createShareToken('Secret Exam', sampleQuestions, 'correct-horse-battery')
    expect(token.startsWith('v1e.')).toBe(true)
    expect(token).not.toContain('Paris')
    expect(token).not.toContain('Secret Exam')

    const parsed = await parseShareToken(token)
    expect(parsed).toEqual({ ok: true, status: 'locked', encrypted: true, token })

    const wrong = await unlockShareToken(token, 'wrong-passphrase')
    expect(wrong.ok).toBe(false)

    const unlocked = await unlockShareToken(token, 'correct-horse-battery')
    expect(unlocked.ok).toBe(true)
    if (unlocked.ok) {
      expect(unlocked.payload.name).toBe('Secret Exam')
      expect(unlocked.payload.questions).toEqual(sampleQuestions)
    }
  })

  it('uses fresh random salt/IV per encryption so identical inputs produce distinct ciphertexts', async () => {
    const t1 = await createShareToken('Quiz', sampleQuestions, 'same-pass')
    const t2 = await createShareToken('Quiz', sampleQuestions, 'same-pass')
    expect(t1).not.toBe(t2)
  })

  it('rejects tampered encrypted tokens', async () => {
    const token = await createShareToken('Quiz', sampleQuestions, 'my-secret')
    const lastChar = token.slice(-1)
    const flipped = `${token.slice(0, -1)}${lastChar === 'A' ? 'B' : 'A'}`
    const result = await unlockShareToken(flipped, 'my-secret')
    expect(result.ok).toBe(false)
  })

  it('rejects oversized tokens and invalid prefixes', async () => {
    const tooBig = `v1o.${'A'.repeat(MAX_SHARE_TOKEN_CHARS + 1)}`
    expect((await parseShareToken(tooBig)).ok).toBe(false)
    expect((await parseShareToken('v9x.abc')).ok).toBe(false)
  })
})

describe('secure share files', () => {
  it('round-trips an unencrypted share file', async () => {
    const raw = await createShareFileContent('Biology Bank', sampleQuestions)
    const parsed = parseShareFileContent(raw)
    expect(parsed.ok).toBe(true)
    if (parsed.ok && parsed.status === 'ready') {
      expect(parsed.payload.name).toBe('Biology Bank')
      expect(parsed.payload.questions).toEqual(sampleQuestions)
    } else {
      throw new Error('Expected open file payload')
    }
  })

  it('round-trips an encrypted share file and rejects wrong passphrases', async () => {
    const raw = await createShareFileContent('Encrypted Bank', sampleQuestions, 's3cr3t-pass')
    expect(raw).not.toContain('Paris')

    const parsed = parseShareFileContent(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok || parsed.status !== 'locked' || !parsed.fileEnvelope) {
      throw new Error('Expected locked file envelope')
    }

    const wrong = await unlockShareFileEnvelope(parsed.fileEnvelope, 'bad-pass')
    expect(wrong.ok).toBe(false)

    const unlocked = await unlockShareFileEnvelope(parsed.fileEnvelope, 's3cr3t-pass')
    expect(unlocked.ok).toBe(true)
    if (unlocked.ok) {
      expect(unlocked.payload.name).toBe('Encrypted Bank')
      expect(unlocked.payload.questions).toEqual(sampleQuestions)
    }
  })

  it('accepts plain exported quiz JSON arrays as a share file', () => {
    const parsed = parseShareFileContent(JSON.stringify(sampleQuestions))
    expect(parsed.ok).toBe(true)
    if (parsed.ok && parsed.status === 'ready') {
      expect(parsed.payload.questions).toEqual(sampleQuestions)
    } else {
      throw new Error('Expected array JSON to load cleanly')
    }
  })

  it('rejects iteration counts below the security floor', async () => {
    const raw = await createShareFileContent('Encrypted Bank', sampleQuestions, 's3cr3t-pass')
    const parsedJson = JSON.parse(raw) as Record<string, unknown>
    parsedJson.iterations = 100
    const parsed = parseShareFileContent(JSON.stringify(parsedJson))
    expect(parsed.ok).toBe(false)
  })
})
