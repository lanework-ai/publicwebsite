import { json } from '@/lib/linehaulstation/http'

// Unknown portal API paths get a JSON 404. Without this, the portal's page
// catch-all would answer them with an HTML page.
const notFound = () => json({ error: 'not_found' }, 404)
export const GET = notFound
export const POST = notFound
export const PUT = notFound
export const PATCH = notFound
export const DELETE = notFound
