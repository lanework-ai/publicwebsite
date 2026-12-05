/**
 * Every transactional email Lanework sends: gated downloads, newsletter welcome
 * and broadcast, the drip sequence, and internal notifications. This is the only
 * email module in the app.
 *
 * Design: light-locked (dark-mode-safe) with a near-black header band carrying the
 * LANEWORK wordmark as text rather than an image, so it renders in every client
 * and there is no logo attachment to go stale. One indigo accent (--lw-accent),
 * white body, indigo buttons.
 *
 * Addresses all come from env so nothing is hardcoded to a domain:
 *   EMAIL_FROM            the visible sender, e.g. research@lanework.ai
 *   SALES_REPLY_TO        where replies land, e.g. hello@lanework.ai
 *   ADMIN_EMAIL           internal notifications destination
 *   PERSONAL_SENDER_EMAIL the human sender on the final drip note
 */
import { Resend } from 'resend'
import { prisma } from '@/lib/prisma'

const resend = new Resend(process.env.RESEND_API_KEY)
const FROM_EMAIL = process.env.EMAIL_FROM || 'onboarding@resend.dev'
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || ''
const REPLY_TO = process.env.SALES_REPLY_TO || 'hello@lanework.ai'
// Links always point at the Lanework site, whatever host the job runs on.
// Defaults to lanework.ai; override with LANEWORK_SITE_URL.
const SITE_ROOT = process.env.LANEWORK_SITE_URL || 'https://lanework.ai'

// Lanework design system (brand/lanework-tokens.css): dark-only, a near-black canvas,
// hairline borders, an off-white text ramp and one indigo accent. Email clients need
// solid colours, so the white-alpha hairlines are pre-blended onto the panel colour.
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Roboto,Helvetica,Arial,sans-serif"
const MONO = "ui-monospace,'SF Mono',Menlo,Consolas,monospace"
const ACCENT = '#4f6bff' // buttons
const LINK = '#7e95ff' // accent-soft: text links and eyebrows, readable on the dark panel
const CANVAS = '#08090a'
const PANEL = '#0d0e10'
const PANEL_ACCENT = '#101528'
const LINE = '#232428' // hairline on the panel
const FG = '#f4f5f6' // headings, emphasis
const FG2 = '#cfd2d6' // body text
const MUTED = '#aab0b8'
const FAINT = '#969ca5'
const DIM = '#888e97'
// The lane-mark lockup (public/email/lanework-logo.png, rendered from
// public/labs/logo-lockup-dark.svg) as a hosted PNG: Gmail and Outlook block SVG.
// It carries its own #08090a background so it stays visible if a client recolours
// the email. EMAIL_ASSET_ROOT lets local previews point at the repo's public/ folder.
const ASSET_ROOT = process.env.EMAIL_ASSET_ROOT || 'https://www.lanework.ai'
const LOGO_URL = `${ASSET_ROOT}/email/lanework-logo.png`

const esc = (v: unknown): string =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const firstName = (full: string): string => {
  const first = (full || '').trim().split(/\s+/)[0] || 'there'
  // Capitalize so lowercase form entries read like a name (matches lib/email.ts).
  return first.charAt(0).toUpperCase() + first.slice(1)
}

function unsubscribeUrl(email: string): string {
  return `${SITE_ROOT}/api/newsletter/unsubscribe?email=${encodeURIComponent(email)}`
}
function unsubscribeHeaders(email: string): Record<string, string> {
  const url = unsubscribeUrl(email)
  return { 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }
}

function button(label: string, href: string): string {
  return `
    <table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">
      <tr>
        <td align="center" bgcolor="${ACCENT}" style="background-color:${ACCENT};border-radius:6px;padding:14px 28px;">
          <a href="${href}" style="display:inline-block;font-family:${FONT};font-size:15px;font-weight:500;line-height:1.1;color:#ffffff;text-decoration:none;white-space:nowrap;"><font color="#ffffff" style="color:#ffffff;">${label}</font></a>
        </td>
      </tr>
    </table>`
}

/**
 * Keeps the design-system colours in Outlook (Outlook.com, Outlook on the web and the
 * new Outlook for Windows). When someone views mail with a light or dark background
 * there, Outlook rewrites inline colours and tags what it changed with data-ogsc (text)
 * and data-ogsb (backgrounds). This gives every element that sets a colour a class
 * named after that colour, plus !important rules scoped to those tags that put the
 * original colour back. Other clients ignore the rules.
 */
function pinColors(html: string): string {
  const fg = new Set<string>()
  const bg = new Set<string>()
  const out = html.replace(/<([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*?)?>/g, (tag, name: string, attrs = '') => {
    const style = /\sstyle="([^"]*)"/.exec(attrs)?.[1]
    if (!style) return tag
    const classes: string[] = []
    const c = /(?:^|;)\s*color:\s*#([0-9a-fA-F]{6})/.exec(style)?.[1]?.toLowerCase()
    const b = /background-color:\s*#([0-9a-fA-F]{6})/.exec(style)?.[1]?.toLowerCase()
    if (c) { fg.add(c); classes.push(`lwc-${c}`) }
    if (b) { bg.add(b); classes.push(`lwb-${b}`) }
    if (!classes.length) return tag
    // Keep a self-closing slash (<img ... />) at the very end of the tag.
    const selfClosing = /\s*\/$/.test(attrs)
    const base = selfClosing ? attrs.replace(/\s*\/$/, '') : attrs
    const withClass = /\sclass="([^"]*)"/.test(base)
      ? base.replace(/\sclass="([^"]*)"/, (_m: string, v: string) => ` class="${v} ${classes.join(' ')}"`)
      : `${base} class="${classes.join(' ')}"`
    return `<${name}${withClass}${selfClosing ? ' /' : ''}>`
  })
  const rules = [
    ...[...fg].map((h) => `[data-ogsc] .lwc-${h}, .lwc-${h}[data-ogsc] { color:#${h} !important; }`),
    ...[...bg].map((h) => `[data-ogsb] .lwb-${h}, .lwb-${h}[data-ogsb] { background-color:#${h} !important; }`),
  ].join('\n    ')
  return out.replace('</style>', `    /* Outlook colour pinning (see pinColors) */\n    ${rules}\n  </style>`)
}

/**
 * Wraps body rows in the Lanework email layout (design system: dark canvas, logo,
 * hairline-bordered panel, weight-500 sentence-case heading, one indigo accent).
 * `body` is interpolated straight into a <table>, so it must be a sequence of
 * <tr><td>...</td></tr> rows. A bare <table> or <p> here is reparented by the HTML
 * parser: it lands outside the padded cell and pushes the footer out of the panel.
 * `eyebrow` is an optional small monospace label above the heading.
 */
function shell(opts: {
  title: string
  preheader: string
  heading: string
  body: string
  footerVariant?: 'marketing' | 'internal' | 'account'
  email?: string
  eyebrow?: string
}): string {
  const year = new Date().getFullYear()
  const unsub =
    opts.footerVariant === 'internal' || opts.footerVariant === 'account' || !opts.email
      ? ''
      : `<p style="margin:8px 0 0 0;font-size:12px;line-height:1.6;color:${DIM};"><a href="${unsubscribeUrl(opts.email)}" style="color:${DIM};text-decoration:underline;">Unsubscribe</a></p>`
  const reason =
    opts.footerVariant === 'internal'
      ? 'Internal notification from Lanework.'
      : opts.footerVariant === 'account'
        ? 'You’re receiving this because Lanework invited you to the Linehaul Station portal.'
        : 'You’re receiving this because you signed up at Lanework.'
  return pinColors(`<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "https://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="https://www.w3.org/1999/xhtml" lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="dark only">
  <meta name="supported-color-schemes" content="dark only">
  <title>${esc(opts.title)}</title>
  <style>
    :root { color-scheme: dark only; supported-color-schemes: dark only; }
    body { margin:0; padding:0; width:100% !important; -webkit-text-size-adjust:100%; background-color:${CANVAS}; }
    table { border-collapse:collapse; }
    a { text-decoration:none; }
    @media only screen and (max-width:600px) { .container { width:100% !important; } .px { padding-left:24px !important; padding-right:24px !important; } }
  </style>
</head>
<body style="margin:0;padding:0;background-color:${CANVAS};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;color:${CANVAS};">${esc(opts.preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${CANVAS}" style="background-color:${CANVAS};">
    <tr><td align="center" style="padding:28px 16px 40px 16px;">
      <table role="presentation" class="container" cellpadding="0" cellspacing="0" border="0" width="600" style="width:600px;max-width:600px;">
        <tr><td class="px" style="padding:4px 8px 24px 8px;">
          <a href="${SITE_ROOT}" style="text-decoration:none;"><img src="${LOGO_URL}" width="212" height="40" alt="LANEWORK" style="display:block;width:212px;height:40px;border:0;outline:none;color:${FG};font-family:${FONT};font-size:18px;font-weight:500;letter-spacing:3px;" /></a>
        </td></tr>
        <tr><td bgcolor="${PANEL}" style="background-color:${PANEL};border:1px solid ${LINE};border-radius:10px;padding:36px 0 8px 0;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" class="px">
            <tr><td class="px" style="padding:0 40px 8px 40px;font-family:${FONT};">
              ${opts.eyebrow ? `<p style="margin:0 0 12px 0;font-family:${MONO};font-size:11px;line-height:1.4;letter-spacing:0.14em;text-transform:uppercase;color:${LINK};">${esc(opts.eyebrow)}</p>` : ''}
              <h1 style="margin:0 0 18px 0;font-size:24px;line-height:1.25;font-weight:500;letter-spacing:-0.01em;color:${FG};">${esc(opts.heading)}</h1>
            </td></tr>
            ${opts.body}
            <tr><td style="padding:0 40px 32px 40px;">&nbsp;</td></tr>
          </table>
        </td></tr>
        <tr><td class="px" align="left" style="padding:22px 8px 0 8px;font-family:${FONT};">
          <p style="margin:0 0 4px 0;font-size:12px;line-height:1.6;color:${DIM};">${reason}</p>
          <p style="margin:0;font-size:12px;line-height:1.6;color:${DIM};">&copy; ${year} Lanework &middot; Applied AI research for logistics</p>
          ${unsub}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`.trim())
}

export function gatedDownloadHtml(data: { name: string; contentTitle: string; contentTypeLabel: string; downloadUrl: string; resourceUrl: string }): string {
  const body = `
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.65;color:${FG2};">
      <p style="margin:0 0 14px 0;">Hi ${esc(firstName(data.name))},</p>
      <p style="margin:0;">Thanks for requesting our ${esc(data.contentTypeLabel)}, &#8220;<strong>${esc(data.contentTitle)}</strong>.&#8221; Your download is one click away.</p>
    </td></tr>
    <tr><td align="center" style="padding:24px 40px;">${button('Download the PDF', data.downloadUrl)}</td></tr>
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:13px;line-height:1.6;color:${FAINT};text-align:center;">
      Button not working? Paste this link into your browser:<br>
      <a href="${data.downloadUrl}" style="color:${LINK};word-break:break-all;">${esc(data.downloadUrl)}</a>
    </td></tr>
    <tr><td class="px" style="padding:22px 40px 0 40px;font-family:${FONT};font-size:14px;line-height:1.6;color:${MUTED};">
      Heads up: this link expires in 24 hours. If it stops working, you can <a href="${data.resourceUrl}" style="color:${LINK};font-weight:500;text-decoration:underline;">grab a fresh one here</a>.
    </td></tr>
    <tr><td class="px" style="padding:22px 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.6;color:${FG2};">
      <p style="margin:0 0 2px 0;">Thanks,</p>
      <p style="margin:0;color:${FG};">The Lanework team</p>
    </td></tr>`
  return shell({ title: `Your download: ${data.contentTitle}`, preheader: `Your copy of "${data.contentTitle}" is ready to download.`, heading: 'Your research is ready', body })
}

export function welcomeHtml(email: string): string {
  const body = `
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.65;color:${FG2};">
      <p style="margin:0 0 14px 0;">Hi there,</p>
      <p style="margin:0;">Thanks for subscribing to Lanework research. You'll get our white papers and benchmarks as they ship: independent analysis of how freight actually moves, no sales pitch.</p>
    </td></tr>
    <tr><td class="px" style="padding:20px 40px 0 40px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" bgcolor="${PANEL_ACCENT}" style="background-color:${PANEL_ACCENT};border-radius:8px;">
        <tr><td width="4" bgcolor="${ACCENT}" style="background-color:${ACCENT};border-radius:8px 0 0 8px;">&nbsp;</td>
        <td style="padding:16px 18px;font-family:${FONT};font-size:14px;line-height:1.7;color:${FG2};">
          <strong style="color:${FG};">What to expect</strong><br>
          Driver retention, carrier performance, and asset utilization research<br>
          Recurring benchmarks and scorecards<br>
          One or two emails a month
        </td></tr>
      </table>
    </td></tr>
    <tr><td align="center" style="padding:24px 40px;">${button('Read the latest research', `${SITE_ROOT}/research`)}</td></tr>
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.6;color:${FG2};">
      <p style="margin:0 0 2px 0;">Best,</p>
      <p style="margin:0;color:${FG};">The Lanework team</p>
    </td></tr>`
  return shell({ title: 'Welcome to Lanework research', preheader: 'Thanks for subscribing. Here is what to expect.', heading: 'Welcome to Lanework', body, email })
}

// ---- Send functions --------------------------------------------------------

export async function sendLaneworkGatedDownloadEmail(payload: {
  to: string
  name: string
  contentType: 'whitepaper' | 'benchmark'
  contentSlug: string
  contentTitle: string
  downloadUrl: string
}) {
  const contentTypeLabel = payload.contentType === 'whitepaper' ? 'research' : 'benchmark'
  const resourceUrl = `${SITE_ROOT}/research/${payload.contentSlug}`
  try {
    const { error } = await resend.emails.send({
      from: `Lanework <${FROM_EMAIL}>`,
      to: payload.to,
      replyTo: REPLY_TO,
      subject: `Your download: ${payload.contentTitle}`,
      headers: unsubscribeHeaders(payload.to),
      html: gatedDownloadHtml({ name: payload.name, contentTitle: payload.contentTitle, contentTypeLabel, downloadUrl: payload.downloadUrl, resourceUrl }),
    })
    if (error) throw error
    return { success: true }
  } catch (error) {
    console.error('[labs-email] gated download send failed:', error)
    return { success: false, error }
  }
}

export async function sendLaneworkNewsletter(email: string) {
  try {
    const welcome = await resend.emails.send({
      from: `Lanework <${FROM_EMAIL}>`,
      to: email,
      replyTo: REPLY_TO,
      subject: 'Welcome to Lanework research',
      headers: unsubscribeHeaders(email),
      html: welcomeHtml(email),
    })
    if (ADMIN_EMAIL) {
      await resend.emails.send({
        from: `Lanework <${FROM_EMAIL}>`,
        to: ADMIN_EMAIL,
        subject: 'New Lanework subscriber',
        html: shell({
          title: 'New Lanework subscriber',
          preheader: `${email} subscribed`,
          heading: 'New subscriber',
          footerVariant: 'internal',
          body: `<tr><td class="px" style="padding:0 40px;font-family:${FONT};font-size:15px;line-height:1.6;color:${FG2};">A new subscriber joined the Lanework research list: <a href="mailto:${esc(email)}" style="color:${LINK};">${esc(email)}</a>.</td></tr>`,
        }),
      })
    }
    if (welcome.error) throw welcome.error
    return { success: true }
  } catch (error) {
    console.error('[labs-email] newsletter send failed:', error)
    return { success: false, error }
  }
}

// ---- Drip nurture (Lanework-voiced, research-first; same Day 2/5/12 cadence) ----

/**
 * Named sender for the final personal note (shared with the RR sequence's sender).
 * Name and address are read together from env so they can never drift apart: setting
 * only PERSONAL_SENDER_EMAIL would otherwise produce a From line like
 * "Alexander at Lanework <someone.else@lanework.ai>".
 */
const PERSONAL = {
  name: process.env.PERSONAL_SENDER_NAME || 'Alexander',
  email: process.env.PERSONAL_SENDER_EMAIL || 'alexander@lanework.ai',
}

interface LaneworkDripContext {
  to: string
  name: string
  contentTitle: string
  contentSlug: string
}

/**
 * Per-paper drip copy, keyed by contentSlug. Mirrors the variantsBySlug pattern in
 * the Rapid Relay app's lib/paid-lp-variants.ts: look the slug up, fall back cleanly
 * when it is not mapped.
 *
 * `paras` are trusted HTML fragments authored here. Anything derived from the lead
 * or the Sanity doc must be passed through esc() when the copy is built.
 */
interface DripStepCopy {
  subject: string
  heading: string
  preheader: string
  paras: string[]
  cta: { label: string; href: string }
}
interface DripPaperCopy {
  step1: DripStepCopy
  step2: DripStepCopy
  /** Step 3 keeps the `One last note, <first>` subject and the unbranded layout. */
  step3: { paras: string[] }
}
type DripCopyFactory = (ctx: LaneworkDripContext) => DripPaperCopy

/**
 * Content-agnostic default. A paper with no entry below still gets copy that is
 * true of any Lanework research, so a newly published paper can never inherit a
 * different paper's argument.
 */
const genericDripCopy: DripCopyFactory = (ctx) => ({
  step1: {
    subject: 'The data behind the paper',
    heading: 'The data behind the paper',
    preheader: 'More research on the same territory, free to read.',
    paras: [
      `A couple of days ago you read &#8220;<strong>${esc(ctx.contentTitle)}</strong>.&#8221; If the findings raised questions, the rest of our research digs into the same territory: driver retention, asset utilization, and the operational data behind fleet results.`,
      'Everything we publish is independent and free to read.',
    ],
    cta: { label: 'Read the research', href: `${SITE_ROOT}/research` },
  },
  step2: {
    subject: 'Start with a study, not a contract',
    heading: 'Start with a study, not a contract',
    preheader: 'How an applied study with Lanework works.',
    paras: [
      'Most of our work starts the way your download did: with a question. Operators bring us a network or a dataset, we run the applied research, and we share what we find. Software only gets built when the evidence earns it.',
      'Here is what that looks like on real networks.',
    ],
    cta: { label: 'See the field work', href: `${SITE_ROOT}/field-work` },
  },
  step3: {
    paras: [
      `${PERSONAL.name} here. I lead research at Lanework. You read &#8220;${esc(ctx.contentTitle)}&#8221; a couple of weeks ago, and I wanted to ask one thing: did it hold up against what you see in your own network?`,
      'Whether a finding matches your data or contradicts it, that is the most useful reply you could send us. And if you want us to look at your network directly, we start with a study, not a contract.',
      'Either way, thanks for reading.',
    ],
  },
})

/** White paper #2: "One in Six Miles Earns $0" (deadhead / empty miles). */
const deadheadDripCopy: DripCopyFactory = (ctx) => ({
  step1: {
    subject: 'One in six miles earns nothing',
    heading: 'One in six miles earns nothing',
    preheader: 'The 2024 deadhead number, and what it costs per truck.',
    paras: [
      `A couple of days ago you read &#8220;<strong>${esc(ctx.contentTitle)}</strong>.&#8221; The number underneath the title is worth sitting with: the average U.S. truckload carrier drove 16.7% of its miles empty in 2024. Across all fleet types the unfiltered range runs 15% to 35%.`,
      'On a truck running 100,000 miles a year at a 20% empty rate, that is about $37,000 gone. Across a 50-truck fleet it is roughly $1.85M a year. Industry-wide, the estimate lands somewhere between $27B and $54B.',
      'It compounds a margin problem that is already tight. Non-fuel operating costs hit a record $1.779 per mile in 2024, against an average truckload operating margin of negative 2.3%.',
    ],
    cta: { label: 'Read the research', href: `${SITE_ROOT}/research` },
  },
  step2: {
    subject: 'Why load boards did not fix it',
    heading: 'Why load boards did not fix it',
    preheader: 'Every fix so far optimizes the wrong unit.',
    paras: [
      'The second half of the paper is the part that tends to take longer to land: deadhead has not survived because nobody attacked it. It survived because every fix attacked the wrong unit.',
      'Load boards, digital freight matching, and AI routing all do the same thing. They find a load for a truck that is already empty and already out of position. That helps at the margin, and reported gains land in the 10% to 45% range, but the architecture that created the empty mile is left untouched.',
      'Relay changes the unit of optimization. It breaks a long haul into regional segments and designs the backhaul into the route before the driver departs, so the return leg is planned rather than hunted. Deadhead moves from a default condition to an exception, and asset utilization moves from roughly 65% toward 80% or better.',
    ],
    cta: { label: 'See the field work', href: `${SITE_ROOT}/field-work` },
  },
  step3: {
    paras: [
      `${PERSONAL.name} here. I lead research at Lanework. You read &#8220;${esc(ctx.contentTitle)}&#8221; a couple of weeks ago, and I wanted to ask one thing: do you know your own deadhead rate, and does it sit above or below the 16.7% average?`,
      'Most operators we talk to either do not measure it at the route level or measure it after the fact, once the empty mile is already paid for. If you have the number and it contradicts what we published, that is genuinely the most useful reply you could send.',
      'And if you want us to look at your network directly, we start with a study, not a contract.',
      'Either way, thanks for reading.',
    ],
  },
})

/**
 * White paper #1: "Driver Retention Is a Data Problem". Originally nurtured by the
 * Rapid Relay sequence; moved here so both papers are Lanework-voiced. The drip cron
 * routes this slug to the Lanework sender regardless of brand.
 */
const driverRetentionDripCopy: DripCopyFactory = (ctx) => ({
  step1: {
    subject: 'Bigger fleets lose more drivers',
    heading: 'Bigger fleets lose more drivers',
    preheader: 'A 94% turnover rate, and why it is not about pay.',
    paras: [
      `A couple of days ago you read &#8220;<strong>${esc(ctx.contentTitle)}</strong>.&#8221; The figure that reframes the whole conversation: large long-haul carriers lose roughly 94% of their drivers every year, against an industry average of 48%.`,
      'The scale of it is easy to lose track of. Replacing one driver costs about $12,799, and the industry spends an estimated $18.7B a year on departures that were largely preventable.',
      'The instinct is to read that as a pay problem. Our research does not support that. Route length, home-time frequency, and asset utilization explain more of the variation in turnover than pay raises do.',
    ],
    cta: { label: 'Read the research', href: `${SITE_ROOT}/research` },
  },
  step2: {
    subject: 'They are not leaving trucking',
    heading: 'They are not leaving trucking',
    preheader: 'Most turnover is a competitive loss, not an industry exit.',
    paras: [
      'The finding in the paper that tends to take longest to land is this one: most turnover is drivers switching carriers, not leaving trucking. That makes it a competitive failure rather than a labor shortage. Those drivers went to operators running better lanes.',
      'The structure shows up clearly in the data. Around 80% of fleets with a length of haul under 500 miles report turnover below 50%, and 49.1% of job-seeking drivers cite the need for consistent miles as a reason for moving.',
      'That is why short-haul, regional, and dedicated operations retain so much better than long-haul OTR. Relay restructures the same three variables that predict exits, which is the structural fix the paper builds toward.',
    ],
    cta: { label: 'See the field work', href: `${SITE_ROOT}/field-work` },
  },
  step3: {
    paras: [
      `${PERSONAL.name} here. I lead research at Lanework. You read &#8220;${esc(ctx.contentTitle)}&#8221; a couple of weeks ago, and I wanted to ask one thing: do you know your own turnover number, and do you know which lanes produce it?`,
      'Most operators can tell us the fleet-wide figure but not the route-level one, and the route level is where the decision that caused the exit actually happened. If your data contradicts what we published, that is genuinely the most useful reply you could send.',
      'And if you want us to look at your network directly, we start with a study, not a contract.',
      'Either way, thanks for reading.',
    ],
  },
})

const DRIP_COPY_BY_SLUG: Record<string, DripCopyFactory> = {
  'driver-retention-is-a-data-problem': driverRetentionDripCopy,
  'one-in-six-miles-earns-zero': deadheadDripCopy,
}

function resolveDripCopy(ctx: LaneworkDripContext): DripPaperCopy {
  return (DRIP_COPY_BY_SLUG[ctx.contentSlug] ?? genericDripCopy)(ctx)
}

/** Render body paragraphs; the last one drops its bottom margin. */
function dripParas(items: string[]): string {
  return items
    .map((p, i) => `<p style="margin:0 0 ${i === items.length - 1 ? '0' : '14px'} 0;">${p}</p>`)
    .join('\n      ')
}

function dripBrandedHtml(ctx: LaneworkDripContext, copy: DripStepCopy): string {
  const body = `
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.65;color:${FG2};">
      <p style="margin:0 0 14px 0;">Hi ${esc(firstName(ctx.name))},</p>
      ${dripParas(copy.paras)}
    </td></tr>
    <tr><td align="center" style="padding:24px 40px;">${button(copy.cta.label, copy.cta.href)}</td></tr>
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.6;color:${FG2};">
      <p style="margin:0 0 2px 0;">Thanks,</p>
      <p style="margin:0;color:${FG};">The Lanework team</p>
    </td></tr>`
  return shell({ title: copy.subject, preheader: copy.preheader, heading: copy.heading, body, email: ctx.to })
}

/** Final note is a plain personal 1:1, deliberately unbranded (no header band). */
function dripFinalHtml(ctx: LaneworkDripContext, copy: DripPaperCopy['step3']): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>One last note</title></head>
<body style="margin:0;padding:24px;background-color:#ffffff;">
  <div style="max-width:560px;margin:0 auto;font-family:${FONT};font-size:15px;line-height:1.7;color:#1a2b3c;">
    <p style="margin:0 0 14px 0;">Hi ${esc(firstName(ctx.name))},</p>
    ${copy.paras.map((p) => `<p style="margin:0 0 14px 0;">${p}</p>`).join('\n    ')}
    <p style="margin:0;">${PERSONAL.name}<br><span style="color:#64748b;font-size:13px;">Lanework · applied AI research for logistics</span></p>
    <p style="margin:24px 0 0 0;font-size:12px;color:#94a3b8;"><a href="${unsubscribeUrl(ctx.to)}" style="color:#94a3b8;text-decoration:underline;">Stop these emails</a></p>
  </div>
</body>
</html>`.trim()
}

/**
 * Subject + HTML for one step of the sequence. Exported so local previews and tests
 * render the real copy rather than duplicating it (see scripts/preview-drip-emails.mjs).
 */
export function renderLaneworkDrip(
  step: 1 | 2 | 3,
  ctx: LaneworkDripContext
): { subject: string; html: string } {
  const copy = resolveDripCopy(ctx)
  const subjects: Record<1 | 2 | 3, string> = {
    1: copy.step1.subject,
    2: copy.step2.subject,
    3: `One last note, ${firstName(ctx.name)}`,
  }
  const htmls: Record<1 | 2 | 3, string> = {
    1: dripBrandedHtml(ctx, copy.step1),
    2: dripBrandedHtml(ctx, copy.step2),
    3: dripFinalHtml(ctx, copy.step3),
  }
  return { subject: subjects[step], html: htmls[step] }
}

/** Lanework drip sender; the drip cron routes lanework-brand leads here. */
export async function sendLaneworkDripEmail(step: 1 | 2 | 3, ctx: LaneworkDripContext) {
  const rendered = renderLaneworkDrip(step, ctx)
  const subjects = { [step]: rendered.subject } as Record<1 | 2 | 3, string>
  const htmls = { [step]: rendered.html } as Record<1 | 2 | 3, string>
  const from = step === 3 ? `${PERSONAL.name} at Lanework <${PERSONAL.email}>` : `Lanework <${FROM_EMAIL}>`
  const replyTo = step === 3 ? PERSONAL.email : REPLY_TO
  try {
    const { data, error } = await resend.emails.send({
      from,
      to: ctx.to,
      replyTo,
      subject: subjects[step],
      html: htmls[step],
      headers: unsubscribeHeaders(ctx.to),
    })
    if (error) throw error
    return { success: true as const, data }
  } catch (error) {
    console.error(`[labs-email] drip step ${step} send failed:`, error)
    return { success: false as const, error }
  }
}

// ---- Blog broadcast (new-note announcement to Lanework subscribers) ----------

export function blogBroadcastHtml(data: {
  title: string
  excerpt: string
  slug: string
  readTime?: string
  categories?: string[]
  mainImageUrl?: string
  recipientEmail: string
}): string {
  const postUrl = `${SITE_ROOT}/blog/${data.slug}`
  const metaBits = [data.categories?.[0], data.readTime].filter(Boolean).map((v) => esc(v as string))
  const body = `
    ${data.mainImageUrl ? `
    <tr><td class="px" style="padding:0 40px 20px 40px;">
      <img src="${data.mainImageUrl}" alt="${esc(data.title)}" width="520" style="width:100%;max-width:520px;height:auto;border-radius:10px;display:block;" />
    </td></tr>` : ''}
    <tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};">
      ${metaBits.length > 0 ? `<p style="margin:0 0 10px 0;font-size:11px;letter-spacing:0.1em;text-transform:uppercase;color:${FAINT};">${metaBits.join(' &middot; ')}</p>` : ''}
      <p style="margin:0 0 18px 0;font-size:16px;line-height:1.65;color:${FG2};">${esc(data.excerpt)}</p>
    </td></tr>
    <tr><td align="center" style="padding:8px 40px 24px 40px;">${button('Read the note', postUrl)}</td></tr>`
  return shell({
    title: data.title,
    preheader: data.excerpt.slice(0, 140),
    heading: data.title,
    body,
    email: data.recipientEmail,
  })
}

/** Sends a new-note broadcast to every LANEWORK-brand subscriber. Mirrors the RR
 *  sendBlogNewsletter return shape so /api/newsletter/send can combine results. */
export async function sendLaneworkBlogNewsletter(postData: {
  title: string
  excerpt: string
  slug: string
  readTime?: string
  categories?: string[]
  mainImageUrl?: string
}) {
  const subscribers = await prisma.newsletter.findMany({
    where: { brand: 'lanework' },
    select: { email: true },
  })
  let sent = 0
  let failed = 0
  const errors: string[] = []
  for (const s of subscribers) {
    try {
      const { error } = await resend.emails.send({
        from: `Lanework <${FROM_EMAIL}>`,
        to: s.email,
        subject: `New note: ${postData.title}`,
        headers: unsubscribeHeaders(s.email),
        html: blogBroadcastHtml({ ...postData, recipientEmail: s.email }),
      })
      if (error) throw error
      sent++
    } catch (error) {
      failed++
      errors.push(`${s.email}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { total: subscribers.length, sent, failed, errors }
}

/* ---- Contact form: internal admin notification ---------------------------- */

interface ContactNotification {
  name: string
  email: string
  company: string
  fleetSize?: string | null
  lengthOfHaul?: string | null
  message?: string | null
  intent?: string | null
}

/**
 * The connect page prefixes the message with `Intent: <label>\n\n` and sends
 * `(no message)` when the field is blank, so the intent survives in the DB and
 * Sanity record. The email already shows it as the "Interested in" row, so drop
 * that prefix here. Exact match only: anything else is shown as sent.
 */
function visibleMessage(message: string | null | undefined, intent: string | null | undefined): string {
  let text = (message ?? '').trim()
  const prefix = intent ? `Intent: ${intent}` : ''
  if (prefix && text.startsWith(prefix) && /^(\r?\n|$)/.test(text.slice(prefix.length))) {
    text = text.slice(prefix.length).trim()
  }
  return text === '(no message)' ? '' : text
}

/** Admin notification body for a contact form submission. Exported for previews. */
export function contactNotificationHtml(contact: ContactNotification): string {
  const row = (label: string, valueHtml: string) => `
        <tr>
          <td style="padding:11px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:13px;font-weight:500;color:${FAINT};width:120px;vertical-align:top;">${esc(label)}</td>
          <td style="padding:11px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:14px;line-height:1.5;color:${FG};">${valueHtml}</td>
        </tr>`

  const message = visibleMessage(contact.message, contact.intent)
  const body = `
    <tr><td class="px" style="padding:0 40px 0 40px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
        ${row('Name', esc(contact.name))}
        ${row('Email', `<a href="mailto:${esc(contact.email)}" style="color:${LINK};text-decoration:underline;">${esc(contact.email)}</a>`)}
        ${row('Company', esc(contact.company))}
        ${contact.intent ? row('Interested in', esc(contact.intent)) : ''}
        ${contact.fleetSize ? row('Fleet size', esc(contact.fleetSize)) : ''}
        ${contact.lengthOfHaul ? row('Length of haul', esc(contact.lengthOfHaul)) : ''}
      </table>
    </td></tr>
    <tr><td class="px" style="padding:24px 40px 0 40px;font-family:${FONT};">
      ${
        message
          ? `<p style="margin:0 0 10px 0;font-size:12px;font-weight:500;letter-spacing:0.06em;text-transform:uppercase;color:${DIM};">Message</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr>
        <td bgcolor="${PANEL_ACCENT}" style="background-color:${PANEL_ACCENT};border-left:4px solid ${ACCENT};border-radius:0 8px 8px 0;padding:16px 18px;font-family:${FONT};font-size:14px;line-height:1.65;color:${FG};word-break:break-word;overflow-wrap:anywhere;">${esc(message).replace(/\r?\n/g, '<br>')}</td>
      </tr></table>`
          : `<p style="margin:0;font-size:13px;line-height:1.6;color:${DIM};">No message provided.</p>`
      }
    </td></tr>`

  return shell({
    title: 'New inquiry',
    preheader: `${contact.name} at ${contact.company}`,
    heading: 'New inquiry',
    body,
    footerVariant: 'internal',
  })
}

/**
 * Notifies the team when someone submits the contact form. Internal only, so it
 * uses the plain internal footer rather than the marketing one, and carries no
 * unsubscribe link. Replies go to the person who filled in the form.
 */
export async function sendContactNotification(contact: ContactNotification) {
  if (!ADMIN_EMAIL) {
    console.warn('[labs-email] ADMIN_EMAIL not set; skipping contact notification')
    return { skipped: true }
  }

  try {
    const { data, error } = await resend.emails.send({
      from: `Lanework <${FROM_EMAIL}>`,
      to: ADMIN_EMAIL,
      replyTo: contact.email,
      subject: `New inquiry from ${contact.company}`,
      html: contactNotificationHtml(contact),
    })
    if (error) {
      console.error('[labs-email] contact notification failed', error)
      return { error }
    }
    return { data }
  } catch (err) {
    console.error('[labs-email] contact notification threw', err)
    return { error: err }
  }
}

// ---------------------------------------------------------------------------
// Station client portals (lanework.ai/linehaulstation, /securedrophook)
// Same Lanework shell as every other email here. Client-facing mail uses the
// `account` footer; Lanework-only notifications use `internal`. Passwords are
// never emailed: invites carry a single-use link where the person sets their own.
// ---------------------------------------------------------------------------

export type StationEmail = { to: string; subject: string; html: string; replyTo?: string }

/** The station-specific words in portal emails. */
export type StationCopy = { name: string; shortlist: string; tzLabel: string }

export function stationCopy(s: { name: string; shortlist: string; tzLabel: string }): StationCopy {
  return { name: s.name, shortlist: s.shortlist, tzLabel: s.tzLabel }
}

const STATION_REPLY_TO = 'research@lanework.ai'
const STATION_ALERT_TO = () => process.env.STATION_ALERT_EMAIL || ADMIN_EMAIL

const p = (html: string, extra = '') =>
  `<tr><td class="px" style="padding:0 40px 14px 40px;font-family:${FONT};font-size:16px;line-height:1.65;color:${FG2};${extra}">${html}</td></tr>`
const small = (html: string) =>
  `<tr><td class="px" style="padding:0 40px 0 40px;font-family:${FONT};font-size:13px;line-height:1.6;color:${FAINT};">${html}</td></tr>`
const signoff = `<tr><td class="px" style="padding:22px 40px 0 40px;font-family:${FONT};font-size:16px;line-height:1.6;color:${FG2};">
      <p style="margin:0 0 2px 0;">Thanks,</p><p style="margin:0;color:${FG};">The Lanework team</p></td></tr>`

export function renderStationInvite(d: { station: StationCopy; name: string; orgName: string; link: string; expiresDays: number }): StationEmail & { to: '' } {
  const st = d.station
  const body = [
    p(`Hi ${esc(firstName(d.name))},`),
    p(`Lanework has set up an account for you on <strong>${esc(st.name)}</strong>, the private portal for the ${esc(st.shortlist)}, as part of <strong>${esc(d.orgName)}</strong>.`),
    p(`Use the button below to choose your password and sign in. Your notes and review statuses are shared with your team on the portal.`),
    `<tr><td align="center" style="padding:10px 40px 24px 40px;">${button('Set your password', d.link)}</td></tr>`,
    small(`This link works once and expires in ${d.expiresDays} days. Button not working? Paste this link into your browser:<br><a href="${esc(d.link)}" style="color:${LINK};word-break:break-all;">${esc(d.link)}</a>`),
    small(`<br>We never send passwords by email. If you weren't expecting this, you can ignore it, or tell us at <a href="mailto:${STATION_REPLY_TO}" style="color:${LINK};">${STATION_REPLY_TO}</a>.`),
    signoff,
  ].join('\n')
  return {
    to: '',
    subject: `Your ${st.name} invite from Lanework`,
    replyTo: STATION_REPLY_TO,
    html: shell({ title: `Your ${st.name} invite`, preheader: `Choose your password to open the ${st.shortlist}.`, heading: `Welcome to ${st.name}`, body, footerVariant: 'account' }),
  }
}

export function renderStationSigninAlert(d: { station: StationCopy; name: string; orgName: string; email: string; when: string }): StationEmail & { to: '' } {
  const st = d.station
  const body = [
    p(`<strong>${esc(d.name)}</strong> at <strong>${esc(d.orgName)}</strong> just signed in to ${esc(st.name)}.`),
    small(`${esc(d.email)} · ${esc(d.when)} (${esc(st.tzLabel)} time). This is their first sign-in today.`),
  ].join('\n')
  return {
    to: '',
    subject: `${d.name} at ${d.orgName} just signed in`,
    html: shell({ title: `${st.name} sign-in`, preheader: `${d.name} at ${d.orgName} just signed in.`, heading: `${st.name} sign-in`, body, footerVariant: 'internal' }),
  }
}

export type DigestPerson = {
  name: string
  orgName: string
  activeMinutes: number
  carriersOpened: number
  notesAdded: number
  statusChanges: number
  exports: number
}

export function renderStationDigest(d: { station: StationCopy; day: string; people: DigestPerson[]; adminUrl: string }): StationEmail & { to: '' } {
  const st = d.station
  const cell = `padding:8px 10px 8px 0;border-bottom:1px solid ${LINE};font-family:${FONT};font-size:14px;color:${FG2};`
  const num = `${cell}text-align:right;`
  const head = `padding:0 10px 6px 0;border-bottom:1px solid #2e3035;font-family:${FONT};font-size:12px;color:${FAINT};text-transform:uppercase;letter-spacing:.04em;`
  const rows = d.people
    .map(
      (x) => `<tr><td style="${cell}"><strong>${esc(x.name)}</strong><br><span style="color:${FAINT};font-size:13px;">${esc(x.orgName)}</span></td>
        <td style="${num}">${x.activeMinutes}</td><td style="${num}">${x.carriersOpened}</td><td style="${num}">${x.notesAdded}</td><td style="${num}">${x.statusChanges}</td><td style="${num}">${x.exports}</td></tr>`,
    )
    .join('')
  const table = `<tr><td class="px" style="padding:0 40px 18px 40px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%">
      <tr><td style="${head}">Person</td><td style="${head}text-align:right;">Active min</td><td style="${head}text-align:right;">Carriers opened</td><td style="${head}text-align:right;">Notes</td><td style="${head}text-align:right;">Statuses</td><td style="${head}text-align:right;">Exports</td></tr>
      ${rows}</table></td></tr>`
  const body = [
    p(`Client activity on ${esc(st.name)} for <strong>${esc(d.day)}</strong> (${esc(st.tzLabel)} time).`),
    table,
    `<tr><td align="center" style="padding:4px 40px 8px 40px;">${button('Open the admin view', d.adminUrl)}</td></tr>`,
  ].join('\n')
  return {
    to: '',
    subject: `${st.name} activity for ${d.day}`,
    html: shell({ title: `${st.name} daily digest`, preheader: `${d.people.length} ${d.people.length === 1 ? 'person was' : 'people were'} active on ${d.day}.`, heading: `${st.name} daily digest`, body, footerVariant: 'internal' }),
  }
}

/**
 * Sends a portal email. With STATION_EMAIL_MODE=log (local runs and tests) the
 * message is written to STATION_EMAIL_LOG_DIR instead of being sent.
 */
export async function sendStationEmail(msg: StationEmail): Promise<{ ok: boolean; error?: string }> {
  if (!msg.to) return { ok: false, error: 'no recipient' }
  if (process.env.STATION_EMAIL_MODE === 'log') {
    const { mkdir, writeFile } = await import('node:fs/promises')
    const dir = process.env.STATION_EMAIL_LOG_DIR || '/tmp/linehaulstation-emails'
    await mkdir(dir, { recursive: true })
    const base = `${Date.now()}-${msg.subject.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}`
    await writeFile(`${dir}/${base}.html`, msg.html)
    await writeFile(`${dir}/${base}.json`, JSON.stringify({ to: msg.to, subject: msg.subject, replyTo: msg.replyTo ?? null }))
    return { ok: true }
  }
  try {
    const { error } = await resend.emails.send({
      from: `Lanework <${FROM_EMAIL}>`,
      to: msg.to,
      replyTo: msg.replyTo || STATION_REPLY_TO,
      subject: msg.subject,
      html: msg.html,
    })
    if (error) {
      console.error('[linehaulstation] email failed:', error)
      return { ok: false, error: error.message }
    }
    return { ok: true }
  } catch (err) {
    console.error('[linehaulstation] email failed:', err)
    return { ok: false, error: err instanceof Error ? err.message : 'send failed' }
  }
}

export function stationAlertRecipient(): string {
  return STATION_ALERT_TO()
}
