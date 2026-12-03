import { useEffect, useRef, useState, type ReactNode } from 'react'
import { labToCss, type Vec3 } from '../color/spaces'
import type { AddResult } from '../db/appdb'
import type { PhotoKind } from '../db/db'

/** Drop files here, or click to pick them. */
export function DropZone({
  onFiles,
  accept = 'image/*,.heic,.heif',
  multiple = true,
  children,
}: {
  onFiles: (files: File[]) => void
  accept?: string
  multiple?: boolean
  children?: ReactNode
}) {
  const [over, setOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  return (
    <div
      className={`dropzone${over ? ' over' : ''}`}
      role="button"
      tabIndex={0}
      onClick={() => input.current?.click()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          input.current?.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        const files = Array.from(e.dataTransfer.files)
        if (files.length) onFiles(files)
      }}
    >
      {children}
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={multiple}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) onFiles(files)
        }}
      />
    </div>
  )
}

/** A button that opens a file picker. */
export function FileButton({
  onFiles,
  accept,
  className,
  children,
}: {
  onFiles: (files: File[]) => void
  accept: string
  className?: string
  children: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" className={className} onClick={() => input.current?.click()}>
        {children}
      </button>
      <input
        ref={input}
        type="file"
        accept={accept}
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ''
          if (files.length) onFiles(files)
        }}
      />
    </>
  )
}

export function Swatch({ lab, size = 28, title }: { lab: Vec3 | null; size?: number; title?: string }) {
  return (
    <span
      className={`swatch${lab ? '' : ' empty'}`}
      style={{ width: size, height: size, background: lab ? labToCss(lab) : undefined }}
      title={title}
    />
  )
}

/** Save text as a file download. */
export function download(text: string, filename: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export type Notice = { kind: 'info' | 'error'; text: string; sticky?: boolean } | null

/** A message for the toast; it clears itself after a few seconds unless it's sticky. */
export function useNotice(): [Notice, (n: Notice) => void] {
  const [notice, setNotice] = useState<Notice>(null)
  useEffect(() => {
    if (!notice || notice.sticky) return
    const t = setTimeout(() => setNotice(null), notice.kind === 'error' ? 9000 : 5000)
    return () => clearTimeout(t)
  }, [notice])
  return [notice, setNotice]
}

/** A floating message, so one coming or going never shifts the page under the pointer. */
export function Toast({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  if (!notice) return null
  return (
    <div className={`toast ${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      <button type="button" className="toast-close" onClick={onClose} aria-label="Dismiss message">
        ×
      </button>
    </div>
  )
}

const PAGE_OF: Record<PhotoKind, string> = { bottle: 'a bottle photo, on the Calibrate page', strip: 'a strip photo, on the Strips page' }

/** What happened when photos were added, in one message. `addedNote` follows the "Added" sentence. */
export function addResultNotice(res: AddResult, kind: PhotoKind, addedNote = ''): NonNullable<Notice> {
  const parts: string[] = []
  const n = res.added.length
  if (n) parts.push(`Added ${n} photo${n === 1 ? '' : 's'}${addedNote}.`)
  const linked = res.linked.length
  if (linked) parts.push(`Linked ${linked} photo${linked === 1 ? '' : 's'} to ${linked === 1 ? 'its strip' : 'their strips'} from a project file.`)
  const same = res.duplicates.filter((d) => d.kind === kind).map((d) => d.name)
  if (same.length) parts.push(`Already added: ${same.join(', ')}.`)
  for (const other of (['bottle', 'strip'] as const).filter((k) => k !== kind)) {
    const names = res.duplicates.filter((d) => d.kind === other).map((d) => d.name)
    if (names.length) parts.push(`Already added as ${PAGE_OF[other]}: ${names.join(', ')}.`)
  }
  if (res.failed.length) parts.push(`Couldn't add ${res.failed.map((f) => `${f.name} (${f.reason})`).join('; ')}.`)
  return { kind: res.failed.length ? 'error' : 'info', text: parts.join(' ') || 'No photos added.' }
}
