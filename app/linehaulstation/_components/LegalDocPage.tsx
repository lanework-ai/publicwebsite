import type { LegalDoc } from '@/lib/linehaulstation/legal'
import { PortalPage } from './Chrome'
import { PrintButton } from './PrintButton'

/** Terms of Use and Privacy Notice: public, so people can read them before agreeing. */
export function LegalDocPage({ doc }: { doc: LegalDoc }) {
  return (
    <PortalPage>
      <article className="lhs-doc">
        <div className="lhs-docmeta">
          <span>
            Version {doc.version}
            {doc.effective ? ` · Effective ${doc.effective}` : ''}
          </span>
          <PrintButton />
        </div>
        {/* Trusted, committed markdown, rendered exactly as written. */}
        <div className="lhs-prose" dangerouslySetInnerHTML={{ __html: doc.html }} />
      </article>
    </PortalPage>
  )
}
