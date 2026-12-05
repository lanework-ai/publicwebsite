'use client'

import { useActionState, useState } from 'react'
import { createOrg, deleteOrg, inviteUser, reinviteUser, uploadDataset, type ActionResult } from './actions'

export const input: React.CSSProperties = {
  font: 'inherit', fontSize: 15, color: 'var(--lw-fg)', background: 'var(--lw-bg)', border: '1px solid var(--lw-line-3)',
  borderRadius: 6, padding: '9px 11px', minWidth: 0,
}
export const btn: React.CSSProperties = {
  font: 'inherit', fontSize: 14, fontWeight: 500, padding: '9px 14px', borderRadius: 6, cursor: 'pointer',
  background: 'var(--btn-solid-bg)', color: 'var(--btn-solid-fg)', border: '1px solid transparent', whiteSpace: 'nowrap',
}
export const ghost: React.CSSProperties = { ...btn, background: 'transparent', color: 'var(--lw-fg)', borderColor: 'var(--lw-line-3)' }
const row: React.CSSProperties = { display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }

function Result({ r }: { r: ActionResult | null }) {
  if (!r) return null
  return (
    <div role="status" style={{ marginTop: 10, fontSize: 14, color: r.ok ? 'var(--lw-fg-2)' : '#e2706a' }}>
      {r.message}
      {r.link ? (
        <div style={{ marginTop: 6, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input readOnly value={r.link} style={{ ...input, flex: 1, minWidth: 260, fontFamily: 'var(--font-mono)', fontSize: 12 }} onFocus={(e) => e.currentTarget.select()} />
          <button type="button" style={ghost} onClick={() => navigator.clipboard?.writeText(r.link!)}>
            Copy link
          </button>
        </div>
      ) : null}
    </div>
  )
}

/** Reads the file in the browser first, so the row-count change can be confirmed before anything is replaced. */
export function UploadForm({ station, currentRows }: { station: string; currentRows: number | null }) {
  const [text, setText] = useState<string | null>(null)
  const [preview, setPreview] = useState<string>('')
  const [result, setResult] = useState<ActionResult | null>(null)
  const [busy, setBusy] = useState(false)

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    setResult(null)
    setText(null)
    const f = e.target.files?.[0]
    if (!f) return
    const t = await f.text()
    try {
      const rows = JSON.parse(t)
      if (!Array.isArray(rows)) throw new Error()
      setText(t)
      setPreview(`${currentRows === null ? 'No data yet' : `${currentRows.toLocaleString('en-US')} rows now`} → ${rows.length.toLocaleString('en-US')} rows in this file.`)
    } catch {
      setPreview('That file isn’t a JSON list of carriers.')
    }
  }

  return (
    <div>
      <div style={row}>
        <input type="file" accept="application/json,.json" onChange={onFile} aria-label="carriers.json file" />
      </div>
      {preview ? <p style={{ fontSize: 14, margin: '10px 0 0' }}>{preview}</p> : null}
      {text ? (
        <button
          type="button"
          style={{ ...btn, marginTop: 10 }}
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            setResult(await uploadDataset(station, text))
            setBusy(false)
          }}
        >
          {busy ? 'Saving…' : 'Replace the carrier data'}
        </button>
      ) : null}
      <Result r={result} />
    </div>
  )
}

export function CreateOrgForm({ station }: { station: string }) {
  const [r, action, pending] = useActionState(createOrg, null)
  return (
    <form action={action}>
      <input type="hidden" name="station" value={station} />
      <div style={row}>
        <input name="name" placeholder="Organization name, e.g. Jeff’s company" required style={{ ...input, flex: 1, minWidth: 240 }} aria-label="Organization name" />
        <button type="submit" style={btn} disabled={pending}>
          {pending ? 'Creating…' : 'Create organization'}
        </button>
      </div>
      <Result r={r} />
    </form>
  )
}

export function InviteForm({ orgs }: { orgs: { id: string; name: string }[] }) {
  const [r, action, pending] = useActionState(inviteUser, null)
  return (
    <form action={action}>
      <div style={row}>
        <select name="orgId" required style={input} aria-label="Organization" defaultValue={orgs.length === 1 ? orgs[0].id : ''}>
          <option value="" disabled>
            Organization
          </option>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
        <input name="name" placeholder="Full name" required style={{ ...input, flex: 1, minWidth: 160 }} aria-label="Full name" />
        <input name="email" type="email" placeholder="Email" required style={{ ...input, flex: 1, minWidth: 200 }} aria-label="Email" />
        <button type="submit" style={btn} disabled={pending || !orgs.length}>
          {pending ? 'Sending…' : 'Send invite'}
        </button>
      </div>
      <Result r={r} />
    </form>
  )
}

export function ReinviteButton({ userId, label }: { userId: string; label: string }) {
  const [r, action, pending] = useActionState(reinviteUser, null)
  return (
    <form action={action}>
      <input type="hidden" name="userId" value={userId} />
      <button type="submit" style={ghost} disabled={pending}>
        {pending ? 'Sending…' : label}
      </button>
      <Result r={r} />
    </form>
  )
}

export function DeleteOrgForm({ orgId, name }: { orgId: string; name: string }) {
  const [r, action, pending] = useActionState(deleteOrg, null)
  return (
    <form action={action}>
      <div style={row}>
        <input name="confirm" placeholder={`Type “${name}” to delete`} style={{ ...input, minWidth: 220 }} aria-label={`Type ${name} to confirm deletion`} />
        <input type="hidden" name="orgId" value={orgId} />
        <button type="submit" style={{ ...ghost, borderColor: '#e2706a' }} disabled={pending}>
          Delete organization
        </button>
      </div>
      <Result r={r} />
    </form>
  )
}
