import { PRIVACY } from '@/lib/linehaulstation/legal'
import { LegalDocPage } from '../_components/LegalDocPage'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Privacy Notice · Linehaul Station' }

export default function PrivacyPage() {
  return <LegalDocPage doc={PRIVACY} />
}
