import { PortalPage } from './_components/Chrome'

export default function PortalNotFound() {
  return (
    <PortalPage>
      <section className="lhs-card lhs-narrow">
        <h1>Page not found</h1>
        <p>That page doesn&rsquo;t exist on Linehaul Station.</p>
        <p>
          <a className="lhs-btn" href="/linehaulstation/shortlist">
            Go to the carrier shortlist
          </a>
        </p>
      </section>
    </PortalPage>
  )
}
