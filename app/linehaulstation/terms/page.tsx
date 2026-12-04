import { TERMS } from '@/lib/linehaulstation/legal'
import { LegalDocPage } from '../_components/LegalDocPage'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Terms of Use · Linehaul Station' }

export default function TermsPage() {
  return <LegalDocPage doc={TERMS} />
}
