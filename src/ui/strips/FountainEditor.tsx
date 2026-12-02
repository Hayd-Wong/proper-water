/** The fountain list: each fountain's code, building and spot. Photos pick up the building from here. */

import { useEffect, useState } from 'react'
import { addFountain, deleteFountain, renameFountain, updateFountain } from '../../db/appdb'
import { MAX_CODE_LENGTH, nextFountainCode, type Fountain } from '../../strips/labels'
import { errorText, type Notice } from '../components'

const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
  if (e.key === 'Enter') e.currentTarget.blur()
}

function FountainRow({ f, count, onNotice }: { f: Fountain; count: number; onNotice: (n: Notice) => void }) {
  const [code, setCode] = useState(f.code)
  const [building, setBuilding] = useState(f.building)
  const [note, setNote] = useState(f.note)
  useEffect(() => setCode(f.code), [f.code])
  useEffect(() => setBuilding(f.building), [f.building])
  useEffect(() => setNote(f.note), [f.note])

  const commitCode = async () => {
    if (code.trim() === f.code) return setCode(f.code)
    try {
      await renameFountain(f.code, code)
      if (count) onNotice({ kind: 'info', text: `Renamed ${f.code} to ${code.trim()} on ${count} photo${count === 1 ? '' : 's'}.` })
    } catch (e) {
      onNotice({ kind: 'error', text: errorText(e) })
      setCode(f.code)
    }
  }
  const remove = async () => {
    const msg = count
      ? `${count} photo${count === 1 ? ' is' : 's are'} labeled ${f.code}. Delete ${f.code} and clear their fountain label?`
      : `Delete fountain ${f.code}?`
    if (!window.confirm(msg)) return
    await deleteFountain(f.code)
  }

  return (
    <div className="fountain-row">
      <input
        className="fountain-code"
        aria-label="Fountain code"
        value={code}
        maxLength={MAX_CODE_LENGTH}
        onChange={(e) => setCode(e.target.value)}
        onBlur={() => void commitCode()}
        onKeyDown={blurOnEnter}
      />
      <input
        aria-label={`${f.code} building`}
        data-fountain-building={f.code}
        placeholder="Building"
        value={building}
        onChange={(e) => setBuilding(e.target.value)}
        onBlur={() => building !== f.building && void updateFountain(f.code, { building: building.trim() })}
        onKeyDown={blurOnEnter}
      />
      <input
        aria-label={`${f.code} location in the building`}
        placeholder="Where (optional), e.g. 2nd floor by the elevators"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => note !== f.note && void updateFountain(f.code, { note: note.trim() })}
        onKeyDown={blurOnEnter}
      />
      <span className="fountain-count muted">
        {count} photo{count === 1 ? '' : 's'}
      </span>
      <button type="button" className="small danger" onClick={() => void remove()} aria-label={`Delete ${f.code}`}>
        Delete
      </button>
    </div>
  )
}

export function FountainEditor({
  fountains,
  counts,
  onNotice,
}: {
  fountains: readonly Fountain[]
  counts: ReadonlyMap<string, number>
  onNotice: (n: Notice) => void
}) {
  const add = async () => {
    try {
      await addFountain({ code: nextFountainCode(fountains), building: '', note: '' })
    } catch (e) {
      onNotice({ kind: 'error', text: errorText(e) })
    }
  }
  return (
    <section className="card" id="fountains">
      <div className="card-head">
        <h2>Fountains</h2>
        <button type="button" className="small" onClick={() => void add()}>
          Add fountain
        </button>
      </div>
      <p className="muted small">
        Set each fountain's building once; its photos fill it in. Changing a code relabels that fountain's photos.
      </p>
      <div className="fountain-table">
        <div className="fountain-row fountain-head" aria-hidden="true">
          <span>Code</span>
          <span>Building</span>
          <span>Where in the building</span>
          <span>Photos</span>
          <span />
        </div>
        {fountains.map((f) => (
          <FountainRow key={f.code} f={f} count={counts.get(f.code) ?? 0} onNotice={onNotice} />
        ))}
      </div>
    </section>
  )
}
