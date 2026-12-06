import { useId, useState } from 'react'
import type { QuizQuestion } from '../types/quiz'
import {
  MAX_SHARE_FILE_BYTES,
  parseShareFileContent,
  unlockShareFileEnvelope,
  type EncryptedShareFileEnvelope,
} from '../utils/share'
import { Spinner } from './Spinner'

interface ShareFileUploaderProps {
  onLoad: (questions: QuizQuestion[], suggestedName?: string) => void
}

/**
 * Import a `.drillmcq.json` (open or AES-256-GCM passphrase-encrypted) share file
 * or an exported quiz JSON file.
 */
export function ShareFileUploader({ onLoad }: ShareFileUploaderProps) {
  const fileId = useId()
  const passId = useId()

  const [fileName, setFileName] = useState<string | null>(null)
  const [lockedEnvelope, setLockedEnvelope] = useState<EncryptedShareFileEnvelope | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [showPassphrase, setShowPassphrase] = useState(false)
  const [unlocking, setUnlocking] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    setError(null)
    setLockedEnvelope(null)
    setPassphrase('')
    setFileName(file.name)

    if (file.size > MAX_SHARE_FILE_BYTES) {
      setError('Share file exceeds the 2 MB limit.')
      return
    }

    try {
      const text = await file.text()
      const parsed = parseShareFileContent(text)
      if (!parsed.ok) {
        setError(parsed.error)
        return
      }
      if (parsed.status === 'locked' && parsed.fileEnvelope) {
        setLockedEnvelope(parsed.fileEnvelope)
        return
      }
      if (parsed.status === 'ready') {
        onLoad(parsed.payload.questions, parsed.payload.name)
      }
    } catch {
      setError('Could not read the selected file.')
    }
  }

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!lockedEnvelope) return
    setUnlocking(true)
    setError(null)
    const result = await unlockShareFileEnvelope(lockedEnvelope, passphrase)
    setUnlocking(false)
    if (result.ok) {
      onLoad(result.payload.questions, result.payload.name)
    } else {
      setError(result.error)
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor={fileId} className="mb-2 block text-sm font-medium text-slate-700 dark:text-slate-300">
          Choose a <code className="text-xs">.drillmcq.json</code> or exported quiz JSON file
        </label>
        <input
          id={fileId}
          type="file"
          accept=".json,.drillmcq,.drillmcq.json,application/json"
          onChange={(e) => void handleFileChange(e)}
          className="block w-full cursor-pointer rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-indigo-600 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white hover:file:bg-indigo-700 dark:border-slate-700 dark:bg-slate-950/50 dark:text-slate-400"
        />
        {fileName !== null && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Selected: {fileName}</p>
        )}
      </div>

      {lockedEnvelope !== null && (
        <form
          onSubmit={(e) => void handleUnlock(e)}
          className="animate-fade-slide-in space-y-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4 dark:border-indigo-900 dark:bg-indigo-950/40"
        >
          <p className="text-sm font-medium text-indigo-900 dark:text-indigo-200">
            🔒 This share file is encrypted. Enter its passphrase to unlock it.
          </p>
          <div className="flex gap-2">
            <label htmlFor={passId} className="sr-only">
              Passphrase
            </label>
            <input
              id={passId}
              type={showPassphrase ? 'text' : 'password'}
              value={passphrase}
              onChange={(e) => {
                setPassphrase(e.target.value)
                if (error) setError(null)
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
          <button
            type="submit"
            disabled={passphrase === '' || unlocking}
            className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {unlocking && <Spinner label={null} />}
            {unlocking ? 'Unlocking…' : 'Unlock & load quiz'}
          </button>
        </form>
      )}

      {error !== null && (
        <div
          role="alert"
          className="animate-fade-slide-in rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/50 dark:text-red-400"
        >
          {error}
        </div>
      )}
    </div>
  )
}
