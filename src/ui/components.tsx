import { useRef, useState, type ReactNode } from 'react'
import { labToCss, type Vec3 } from '../color/spaces'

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
export function FileButton({ onFiles, accept, children }: { onFiles: (files: File[]) => void; accept: string; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button type="button" onClick={() => input.current?.click()}>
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
