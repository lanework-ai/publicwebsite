'use client'

export function PrintButton() {
  return (
    <button type="button" className="lhs-btn ghost lhs-noprint" onClick={() => window.print()}>
      Print
    </button>
  )
}
