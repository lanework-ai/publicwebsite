import { apiNotFound } from '@/lib/linehaulstation/handlers'

// Unknown portal API paths get a JSON 404. Without this, the portal's page
// catch-all would answer them with an HTML page.
export const GET = apiNotFound
export const POST = apiNotFound
export const PUT = apiNotFound
export const PATCH = apiNotFound
export const DELETE = apiNotFound
