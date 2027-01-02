import { CRM_COLLECTIONS, getCrmDb, str } from '../../../utils/crm'
import { getUserSession } from '../../../utils/auth'

/**
 * GET /api/crm/search?q=…&scope=all|mine — the search box at the top of the CRM.
 * Finds dealerships by name, code, group, city, website or phone, and people by name, title, email
 * or phone, in every territory. Phone numbers match however they are written. Read-only.
 */
const LIMIT = 12
const digits = (v: unknown) => String(v ?? '').replace(/\D/g, '')

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const q = str(query.q, 80).toLowerCase()
  if (q.length < 2) return { results: [] }
  const session = await getUserSession(event)
  const mine = str(query.scope, 10) === 'mine' ? session?.id || '__none' : ''
  const db = await getCrmDb()
  const [dealerships, contacts] = await Promise.all([
    db.collection(CRM_COLLECTIONS.dealerships).find({ archivedAt: null, ...(mine ? { assignedUserId: mine } : {}) },
      { projection: { dealershipId: 1, name: 1, dealerGroup: 1, city: 1, state: 1, zip: 1, phone: 1, website: 1, stage: 1 } }).toArray(),
    db.collection(CRM_COLLECTIONS.contacts).find({ isActive: true },
      { projection: { dealershipId: 1, firstName: 1, lastName: 1, jobTitle: 1, role: 1, email: 1, phone: 1, mobile: 1, isPrimary: 1 } }).toArray(),
  ])
  const words = q.split(/\s+/).filter(Boolean)
  const num = digits(q)
  // "860 555" is a phone number, "Route 66 Honda" is a name.
  const phoneLike = num.length >= 3 && !/[a-z]/.test(q)
  const hit = (text: string) => words.every(w => text.includes(w))

  const byDealer = new Map<string, any[]>()
  for (const c of contacts) { const list = byDealer.get(c.dealershipId); if (list) list.push(c); else byDealer.set(c.dealershipId, [c]) }

  const out: { rank: number, row: any }[] = []
  for (const d of dealerships) {
    const id = d._id.toString()
    const name = String(d.name || '').toLowerCase()
    const people = (byDealer.get(id) || []).sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary))
    const personName = (c: any) => `${c.firstName || ''} ${c.lastName || ''}`.trim()
    const person = people.find(c => phoneLike
      ? [c.phone, c.mobile].some(p => digits(p).includes(num))
      : hit(`${personName(c)} ${c.jobTitle || ''} ${c.email || ''} ${name}`.toLowerCase()) && words.some(w => `${personName(c)} ${c.jobTitle || ''} ${c.email || ''}`.toLowerCase().includes(w)))
    const dealerHit = phoneLike
      ? digits(d.phone).includes(num) || String(d.zip || '').startsWith(num)
      : hit([d.name, d.dealershipId, d.dealerGroup, d.city, d.state, d.website].filter(Boolean).join(' ').toLowerCase())
    if (!person && !dealerHit) continue
    const shown = person || people[0] || null
    const rank = name.startsWith(q) ? 0 : name.includes(q) ? 1 : person && personName(person).toLowerCase().startsWith(q) ? 1 : person ? 2 : 3
    out.push({ rank, row: {
      id, name: d.name, city: d.city || '', state: d.state || '', group: d.dealerGroup || '', stage: d.stage, phone: d.phone || '',
      matchedPerson: !!person && !name.includes(q),
      contact: shown ? { name: personName(shown), title: shown.jobTitle || shown.role || '', phone: shown.mobile || shown.phone || '' } : null,
    } })
  }
  out.sort((a, b) => a.rank - b.rank || String(a.row.name).localeCompare(String(b.row.name)))
  return { results: out.slice(0, LIMIT).map(o => o.row), total: out.length }
})
