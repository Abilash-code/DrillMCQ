import { useId, useRef, useState } from 'react'
import type { QuizQuestion, SavedQuiz } from '../types/quiz'
import { getCategories, isMultiAnswer } from '../utils/quiz'
import {
  unlockShareToken,
  type ParsedShareSource,
  type SharedQuizPayload,
} from '../utils/share'
import { Modal } from './Modal'
import { Spinner } from './Spinner'

interface SharedQuizModalProps {
  source: ParsedShareSource
  findDuplicate: (questions: QuizQuestion[]) => SavedQuiz | null
  storageAvailable: boolean
  onSaveAndStart: (name: string, questions: QuizQuestion[]) => void
  onSaveToLibrary: (name: string, questions: QuizQuestion[]) => void
  onStartWithoutSaving: (questions: QuizQuestion[]) => void
  onOpenExisting: (saved: SavedQuiz) => void
  onDismiss: () => void
}

/**
 * Consent-first preview and decryption modal for incoming `#share=` links.
 * Never writes to localStorage or starts a quiz until the recipient confirms.
 */
export function SharedQuizModal({
  source,
  findDuplicate,
  storageAvailable,
  onSaveAndStart,
  onSaveToLibrary,
  onStartWithoutSaving,
  onOpenExisting,
  onDismiss,
}: SharedQuizModalProps) {
  const titleId = useId()
  const passId = useId()
  const passInputRef = useRef<HTMLInputElement>(null)
  const dismissRef = useRef<HTMLButtonElement>(null)

  const [passphrase, setPassphrase] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [unlockError, setUnlockError] = useState<string | null>(null)
  const [unlockedPayload, setUnlockedPayload] = useState<SharedQuizPayload | null>(null)

  const payload =
    unlockedPayload ?? (source.ok && source.status === 'ready' ? source.payload : null)
  const isLocked = source.ok && source.status === 'locked' && unlockedPayload === null
  const wasEncrypted = source.ok && source.encrypted
  const duplicate = payload ? findDuplicate(payload.questions) : null
  const categories = payload ? getCategories(payload.questions) : []

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!source.ok || source.status !== 'locked' || !source.token) return
    setUnlocking(true)
    setUnlockError(null)
    const result = await unlockShareToken(source.token, passphrase)
    setUnlocking(false)
    if (result.ok) {
      setUnlockedPayload(result.payload)
    } else {
      setUnlockError(result.error)
    }
  }

  return (
    <Modal
      labelledBy={titleId}
      onClose={onDismiss}
      initialFocusRef={isLocked ? passInputRef : dismissRef}
      panelClassName="max-w-lg"
    >
      {!source.ok ? (
        <div className="space-y-4">
          <h2 id={titleId} className="text-lg font-semibold">
            Could not open shared quiz
          </h2>
          <p
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400"
          >
            {source.error}
          </p>
          <div className="flex justify-end">
            <button
              ref={dismissRef}
              type="button"
              onClick={onDismiss}
              className="min-h-11 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
            >
              Close
            </button>
          </div>
        </div>
      ) : isLocked ? (
        <form onSubmit={(e) => void handleUnlock(e)} className="space-y-4">
          <div>
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
              🔒 Encrypted shared quiz
            </span>
            <h2 id={titleId} className="mt-2 text-lg font-semibold">
              Enter passphrase to unlock
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              This quiz link is end-to-end encrypted with AES-256-GCM. Decryption runs locally in
              your browser.
            </p>
          </div>

          <div>
            <label htmlFor={passId} className="mb-1.5 block text-sm font-medium">
              Passphrase
            </label>
            <div className="flex gap-2">
              <input
                id={passId}
                ref={passInputRef}
                type={showPassphrase ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => {
                  setPassphrase(e.target.value)
                  if (unlockError) setUnlockError(null)
                }}
                placeholder="Enter passphrase…"
                className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-900"
              />
              <button
                type="button"
                onClick={() => setShowPassphrase((v) => !v)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
              >
                {showPassphrase ? 'Hide' : 'Show'}
              </button>
            </div>
          </div>

          {unlockError !== null && (
            <p
              role="alert"
              className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400"
            >
              {unlockError}
            </p>
          )}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={onDismiss}
              className="min-h-11 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={passphrase === '' || unlocking}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {unlocking && <Spinner label={null} />}
              {unlocking ? 'Unlocking…' : 'Unlock quiz'}
            </button>
          </div>
        </form>
      ) : (
        payload !== null && (
          <div className="space-y-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                  {wasEncrypted ? '🔒 Encrypted quiz unlocked' : '🔗 Shared quiz'}
                </span>
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                  {payload.questions.length} question{payload.questions.length === 1 ? '' : 's'}
                </span>
              </div>
              <h2 id={titleId} className="mt-2 text-lg font-semibold break-words">
                {payload.name}
              </h2>
              {categories.length > 0 && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Categories: {categories.slice(0, 5).join(', ')}
                  {categories.length > 5 ? ` (+${categories.length - 5} more)` : ''}
                </p>
              )}
            </div>

            <div className="max-h-48 space-y-2 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950/50">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Preview
              </p>
              {payload.questions.slice(0, 3).map((q, idx) => (
                <div
                  key={q.id}
                  className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <p className="font-medium">
                    {idx + 1}. {q.question}
                  </p>
                  <p className="mt-1 text-slate-500 dark:text-slate-400">
                    {q.options.length} options ·{' '}
                    {isMultiAnswer(q) ? `${q.correctAnswers.length} correct answers` : 'Single answer'}
                  </p>
                </div>
              ))}
              {payload.questions.length > 3 && (
                <p className="text-center text-xs text-slate-500 dark:text-slate-400">
                  …and {payload.questions.length - 3} more questions
                </p>
              )}
            </div>

            {duplicate !== null && (
              <p className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300">
                These exact questions are already in your Quiz Library as{' '}
                <strong>{duplicate.name}</strong>.
              </p>
            )}

            <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap sm:justify-end">
              <button
                ref={dismissRef}
                type="button"
                onClick={onDismiss}
                className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
              >
                Dismiss
              </button>
              {duplicate !== null ? (
                <button
                  type="button"
                  onClick={() => onOpenExisting(duplicate)}
                  className="min-h-11 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
                >
                  Open “{duplicate.name}”
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onStartWithoutSaving(payload.questions)}
                    className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
                  >
                    Start without saving
                  </button>
                  {storageAvailable && (
                    <>
                      <button
                        type="button"
                        onClick={() => onSaveToLibrary(payload.name, payload.questions)}
                        className="min-h-11 rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-sm font-semibold text-indigo-700 shadow-sm transition-colors hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-950"
                      >
                        Save to Library
                      </button>
                      <button
                        type="button"
                        onClick={() => onSaveAndStart(payload.name, payload.questions)}
                        className="min-h-11 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
                      >
                        Save & Start
                      </button>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        )
      )}
    </Modal>
  )
}
