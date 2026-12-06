import { useEffect, useId, useRef, useState } from 'react'
import { playSound } from '../services/sound'
import type { QuizQuestion } from '../types/quiz'
import {
  buildShareUrl,
  createShareFileContent,
  createShareToken,
  URL_LENGTH_WARNING_CHARS,
} from '../utils/share'
import { Modal } from './Modal'
import { Spinner } from './Spinner'

interface ShareQuizDialogProps {
  quizName: string
  questions: QuizQuestion[]
  onClose: () => void
}

function toSafeFilename(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${slug || 'quiz'}.drillmcq.json`
}

/**
 * Generate an integrity-checked (or AES-256-GCM passphrase-encrypted) share link
 * and optional `.drillmcq.json` file, entirely in the browser.
 */
export function ShareQuizDialog({ quizName, questions, onClose }: ShareQuizDialogProps) {
  const titleId = useId()
  const passId = useId()
  const urlId = useId()
  const closeRef = useRef<HTMLButtonElement>(null)

  const [protect, setProtect] = useState(true)
  const [passphrase, setPassphrase] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [shareUrl, setShareUrl] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const effectivePassphrase = protect ? passphrase : ''
  const needsPassphrase = protect && passphrase.trim() === ''

  useEffect(() => {
    setCopied(false)
    setError(null)
    if (needsPassphrase) {
      setShareUrl(null)
      setGenerating(false)
      return
    }

    let cancelled = false
    setGenerating(true)
    const timer = window.setTimeout(() => {
      void createShareToken(quizName, questions, effectivePassphrase)
        .then((token) => {
          if (cancelled) return
          setShareUrl(buildShareUrl(token))
          setError(null)
        })
        .catch((err) => {
          if (cancelled) return
          setShareUrl(null)
          setError(err instanceof Error ? err.message : 'Could not build share link.')
        })
        .finally(() => {
          if (!cancelled) setGenerating(false)
        })
    }, 180)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [quizName, questions, effectivePassphrase, needsPassphrase])

  const handleCopy = async () => {
    if (!shareUrl) return
    try {
      await navigator.clipboard.writeText(shareUrl)
      playSound('save')
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      setError('Clipboard copy was blocked by the browser. Select the link above and copy it manually.')
    }
  }

  const handleDownloadFile = async () => {
    if (needsPassphrase) return
    setError(null)
    try {
      const content = await createShareFileContent(quizName, questions, effectivePassphrase)
      const blob = new Blob([content], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = toSafeFilename(quizName)
      a.click()
      URL.revokeObjectURL(url)
      playSound('save')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create share file.')
    }
  }

  const isLongUrl = shareUrl !== null && shareUrl.length > URL_LENGTH_WARNING_CHARS

  return (
    <Modal
      labelledBy={titleId}
      onClose={onClose}
      initialFocusRef={closeRef}
      panelClassName="max-w-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id={titleId} className="text-lg font-semibold">
            Share “{quizName || 'Quiz'}”
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {questions.length} question{questions.length === 1 ? '' : 's'} · zero server storage
          </p>
        </div>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close share dialog"
          className="flex size-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
        >
          ✕
        </button>
      </div>

      <p className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs leading-relaxed text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300">
        <strong>Private by design:</strong> Quiz data stays in the URL{' '}
        <code className="rounded bg-emerald-100 px-1 dark:bg-emerald-900/60">#share=</code>{' '}
        fragment (never sent to any server). Only the quiz name and questions are shared — never
        your progress, scores, or API keys.
      </p>

      <div className="mt-4 space-y-4">
        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={protect}
            onChange={(e) => setProtect(e.target.checked)}
            className="mt-0.5 size-4 accent-indigo-600"
          />
          <span>
            <span className="font-medium">Encrypt with a passphrase (AES-256-GCM)</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              Recommended — anyone without the passphrase cannot read the questions or answers.
            </span>
          </span>
        </label>

        {protect && (
          <div>
            <label htmlFor={passId} className="mb-1.5 block text-sm font-medium">
              Passphrase
            </label>
            <div className="flex gap-2">
              <input
                id={passId}
                type={showPassphrase ? 'text' : 'password'}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Enter a passphrase to share separately…"
                autoComplete="off"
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
        )}

        <div>
          <label htmlFor={urlId} className="mb-1.5 block text-sm font-medium">
            Share link
          </label>
          <div className="flex gap-2">
            <input
              id={urlId}
              type="text"
              readOnly
              value={
                needsPassphrase
                  ? 'Enter a passphrase above to generate an encrypted link…'
                  : generating
                    ? 'Generating secure link…'
                    : (shareUrl ?? '')
              }
              onFocus={(e) => {
                if (shareUrl) e.currentTarget.select()
              }}
              className="min-w-0 flex-1 rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
            />
            <button
              type="button"
              disabled={!shareUrl || generating}
              onClick={() => void handleCopy()}
              className="inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {generating && <Spinner label={null} />}
              {copied ? '✓ Copied' : 'Copy link'}
            </button>
          </div>
          {isLongUrl && (
            <p className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              This link is {shareUrl.length.toLocaleString()} characters long — some messaging apps
              may truncate long URLs. Downloading a share file below is safer for large banks.
            </p>
          )}
        </div>

        {error !== null && (
          <p
            role="alert"
            className="rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400"
          >
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <button
            type="button"
            disabled={needsPassphrase || generating}
            onClick={() => void handleDownloadFile()}
            className="min-h-10 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium shadow-sm transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
          >
            ⬇ Download {protect ? 'encrypted ' : ''}share file
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-10 rounded-xl px-4 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            Done
          </button>
        </div>
      </div>
    </Modal>
  )
}
