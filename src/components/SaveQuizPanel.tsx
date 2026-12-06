import { useId, useState } from 'react'
import type { SavedQuiz } from '../types/quiz'

interface SaveQuizPanelProps {
  questionCount: number
  /** A library entry already holding these exact questions, if any. */
  duplicate: SavedQuiz | null
  /** Set once this import has been saved, so the panel can confirm it. */
  savedName: string | null
  onSave: (name: string) => void
  onUpdate: (quizId: string) => void
  /** Offered once saved, to edit the saved quiz's JSON or plain-text questions. */
  onEdit?: () => void
  /** Share the loaded quiz via encrypted link or file. */
  onShare?: () => void
  /** False when localStorage is unavailable — saving wouldn't survive. */
  storageAvailable: boolean
}

/**
 * Offered alongside the setup screen after an import validates: name the quiz
 * and keep it in the local library. Re-importing something already saved
 * offers an update instead of quietly creating a duplicate.
 */
export function SaveQuizPanel({
  questionCount,
  duplicate,
  savedName,
  onSave,
  onUpdate,
  onEdit,
  onShare,
  storageAvailable,
}: SaveQuizPanelProps) {
  const inputId = useId()
  const [name, setName] = useState(duplicate?.name ?? '')
  const [error, setError] = useState<string | null>(null)

  const handleSave = () => {
    if (name.trim() === '') {
      setError('Give the quiz a name so you can find it later.')
      return
    }
    setError(null)
    onSave(name)
  }

  if (savedName !== null) {
    return (
      <div
        role="status"
        className="animate-fade-slide-in flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-green-300 bg-green-50 p-4 text-sm text-green-800 dark:border-green-900 dark:bg-green-950/50 dark:text-green-400"
      >
        <p>
          <strong>{savedName}</strong> is saved in your Quiz Library. Configure and start it below.
        </p>
        {(onEdit !== undefined || onShare !== undefined) && (
          <div className="flex flex-wrap gap-2">
            {onShare !== undefined && (
              <button
                type="button"
                onClick={onShare}
                className="min-h-10 shrink-0 rounded-xl border border-green-400 bg-white px-3.5 py-2 text-xs font-semibold text-green-800 shadow-sm transition-colors hover:bg-green-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600 dark:border-green-800 dark:bg-slate-900 dark:text-green-300 dark:hover:bg-green-950"
              >
                Share
              </button>
            )}
            {onEdit !== undefined && (
              <button
                type="button"
                onClick={onEdit}
                className="min-h-10 shrink-0 rounded-xl border border-green-400 bg-white px-3.5 py-2 text-xs font-semibold text-green-800 shadow-sm transition-colors hover:bg-green-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-600 dark:border-green-800 dark:bg-slate-900 dark:text-green-300 dark:hover:bg-green-950"
              >
                Edit JSON / input
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  if (!storageAvailable) {
    return (
      <div
        role="status"
        className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-400"
      >
        Your browser is blocking local storage, so quizzes can't be saved to the library. You can
        still take this quiz now.
      </div>
    )
  }

  return (
    <div className="animate-fade-slide-in rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold">Save to your Quiz Library</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            Keep these {questionCount} questions in this browser so you can retake them later.
          </p>
        </div>
        {onShare !== undefined && (
          <button
            type="button"
            onClick={onShare}
            className="min-h-10 shrink-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Share quiz
          </button>
        )}
      </div>

      {duplicate !== null && (
        <div className="mt-4 rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-sm text-indigo-800 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300">
          <p>
            These questions are already saved as <strong>{duplicate.name}</strong>.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onUpdate(duplicate.id)}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition-colors hover:bg-indigo-700"
            >
              Update “{duplicate.name}”
            </button>
          </div>
          <p className="mt-2 text-xs">
            Updating replaces the saved questions and clears any unfinished attempt. Past results are
            kept. Or save a separate copy under a new name below.
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium">
            Quiz name
          </label>
          <input
            id={inputId}
            type="text"
            value={name}
            maxLength={120}
            onChange={(e) => {
              setName(e.target.value)
              if (error) setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSave()
            }}
            placeholder="e.g. Pharmacology — Unit 3"
            aria-invalid={error !== null}
            aria-describedby={error ? `${inputId}-error` : undefined}
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/30 dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
        <button
          type="button"
          onClick={handleSave}
          className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 font-medium shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:hover:bg-slate-800"
        >
          {duplicate !== null ? 'Save as new copy' : 'Save quiz'}
        </button>
      </div>

      {error !== null && (
        <p id={`${inputId}-error`} role="alert" className="mt-2 text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </div>
  )
}
