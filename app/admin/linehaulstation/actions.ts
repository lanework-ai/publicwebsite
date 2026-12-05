'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { prisma } from '@/lib/prisma'
import { renderStationInvite, sendStationEmail, stationCopy } from '@/lib/labs-email'
import { assertAdmin, issueInvite } from '@/lib/linehaulstation/admin'
import { createSeededOrg } from '@/lib/linehaulstation/book'
import { INVITE_DAYS } from '@/lib/linehaulstation/config'
import { saveDataset, validateCarriers } from '@/lib/linehaulstation/dataset'
import { publicOrigin } from '@/lib/linehaulstation/http'
import { STATIONS, isStationKey, type StationConfig } from '@/lib/linehaulstation/stations'

export type ActionResult = { ok: boolean; message: string; link?: string }

const PAGE = '/admin/linehaulstation'
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v)

// Server Actions can be called with any arguments, so the station is always
// checked here: taken from the form and validated, or read from the organization.
const stationOf = (v: unknown): StationConfig | null => (isStationKey(v) ? STATIONS[v] : null)
const pageFor = (s: StationConfig) => (s.key === 'linehaulstation' ? PAGE : `${PAGE}?station=${s.key}`)

export async function uploadDataset(station: string, text: string): Promise<ActionResult> {
  await assertAdmin()
  const s = stationOf(station)
  if (!s) return { ok: false, message: 'Unknown station.' }
  const v = validateCarriers(s, text)
  if (!v.ok) return { ok: false, message: v.error }
  await saveDataset(s, v.rows, v.version)
  revalidatePath(PAGE)
  return { ok: true, message: `Saved ${v.rows.length.toLocaleString('en-US')} carriers.` }
}

export async function createOrg(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  await assertAdmin()
  const s = stationOf(form.get('station'))
  if (!s) return { ok: false, message: 'Unknown station.' }
  const name = String(form.get('name') ?? '').trim().slice(0, 120)
  if (!name) return { ok: false, message: 'Enter the organization’s name.' }
  try {
    const r = await createSeededOrg(s, name)
    revalidatePath(PAGE)
    return { ok: true, message: `Created ${name} with ${r.notes} research notes and ${r.notFit} carriers marked Not a fit.` }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not create it.' }
  }
}

async function sendInvite(userId: string): Promise<ActionResult> {
  const user = await prisma.stationUser.findUnique({ where: { id: userId }, include: { org: true } })
  if (!user) return { ok: false, message: 'That person no longer exists.' }
  const s = stationOf(user.org.station)
  if (!s) return { ok: false, message: 'That person’s organization has an unknown station.' }
  const token = await issueInvite(user.id)
  const link = `${publicOrigin(await headers())}${s.base}/invite/${token}`
  const msg = renderStationInvite({ station: stationCopy(s), name: user.name, orgName: user.org.name, link, expiresDays: INVITE_DAYS })
  const sent = await sendStationEmail({ ...msg, to: user.email })
  revalidatePath(PAGE)
  return sent.ok
    ? { ok: true, message: `Invite emailed to ${user.email}. The link below also works, once, for ${INVITE_DAYS} days.`, link }
    : { ok: false, message: `The email didn’t send (${sent.error}). Send the person this link yourself; it works once, for ${INVITE_DAYS} days.`, link }
}

export async function inviteUser(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  await assertAdmin()
  const orgId = String(form.get('orgId') ?? '')
  const name = String(form.get('name') ?? '').trim().slice(0, 120)
  const email = String(form.get('email') ?? '').trim().toLowerCase().slice(0, 254)
  if (!isUuid(orgId) || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, message: 'Choose an organization and enter a name and a valid email.' }
  }
  const org = await prisma.stationOrg.findUnique({ where: { id: orgId } })
  if (!org) return { ok: false, message: 'That organization no longer exists.' }
  // One email address belongs to one person at one station.
  const existing = await prisma.stationUser.findUnique({ where: { email }, include: { org: true } })
  if (existing && existing.orgId !== orgId) {
    if (existing.org.station !== org.station) {
      const other = stationOf(existing.org.station)?.name ?? existing.org.station
      return {
        ok: false,
        message: `${email} already has a ${other} account. An email address can only be used at one station; for a second account use another address (for example name+${org.station === 'securedrophook' ? 'sdh' : 'lhs'}@…).`,
      }
    }
    return { ok: false, message: `${email} already belongs to another organization.` }
  }
  const user = existing
    ? await prisma.stationUser.update({ where: { id: existing.id }, data: { name, active: true } })
    : await prisma.stationUser.create({ data: { orgId, name, email } })
  return sendInvite(user.id)
}

export async function reinviteUser(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  await assertAdmin()
  const userId = String(form.get('userId') ?? '')
  if (!isUuid(userId)) return { ok: false, message: 'Unknown person.' }
  await prisma.stationUser.update({ where: { id: userId }, data: { active: true } })
  return sendInvite(userId)
}

export async function setUserActive(form: FormData): Promise<void> {
  await assertAdmin()
  const userId = String(form.get('userId') ?? '')
  const active = form.get('active') === 'true'
  if (!isUuid(userId)) return
  // Deactivating ends every session at once: the next request is signed out.
  await prisma.$transaction([
    prisma.stationUser.update({ where: { id: userId }, data: { active } }),
    ...(active ? [] : [prisma.stationSession.deleteMany({ where: { userId } })]),
  ])
  revalidatePath(PAGE)
}

export async function deleteOrg(_: ActionResult | null, form: FormData): Promise<ActionResult> {
  await assertAdmin()
  const orgId = String(form.get('orgId') ?? '')
  const confirm = String(form.get('confirm') ?? '').trim()
  if (!isUuid(orgId)) return { ok: false, message: 'Unknown organization.' }
  const org = await prisma.stationOrg.findUnique({ where: { id: orgId } })
  if (!org) return { ok: false, message: 'Already deleted.' }
  if (confirm !== org.name) return { ok: false, message: `Type the organization’s exact name (${org.name}) to delete it.` }
  await prisma.stationOrg.delete({ where: { id: orgId } })
  revalidatePath(PAGE)
  // This runs from the organization's own page, which no longer exists: go back to
  // the overview (re-rendering in place would show "not found").
  const back = pageFor(stationOf(org.station) ?? STATIONS.linehaulstation)
  redirect(`${back}${back.includes('?') ? '&' : '?'}deleted=${encodeURIComponent(org.name)}`)
}
