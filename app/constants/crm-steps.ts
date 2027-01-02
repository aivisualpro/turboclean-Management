import { DEALERSHIP_STAGES } from '~/constants/crm'

/**
 * The 14 pipeline stages, shown as five plain steps. Only the look: the real stage is what is saved,
 * filtered and reported everywhere.
 */
export const CRM_STEPS = [
  { key: 'find', label: 'Find', stages: ['Research Needed', 'Researched', 'Ready to Contact'] },
  { key: 'reach', label: 'Reach', stages: ['Outreach Active'] },
  { key: 'talk', label: 'Talk', stages: ['Replied', 'Conversation'] },
  { key: 'meet', label: 'Meet', stages: ['Meeting Scheduled', 'Meeting Completed'] },
  { key: 'close', label: 'Close', stages: ['Opportunity', 'Proposal Sent', 'Negotiating'] },
] as const
/** 0–4 for an open deal, -1 for Won, Lost and Nurture. */
export const crmStepIndex = (stage: string) => CRM_STEPS.findIndex(s => (s.stages as readonly string[]).includes(stage))
/** "step:talk" — a filter value that means "any stage of this step". */
export const CRM_STEP_FILTERS: readonly string[] = CRM_STEPS.map(s => `step:${s.key}`)
export const CRM_STAGE_FILTERS: readonly string[] = [...DEALERSHIP_STAGES, ...CRM_STEP_FILTERS]
export function crmStageMatches(filter: string, stage: string) {
  if (filter === 'all') return true
  if (!filter.startsWith('step:')) return filter === stage
  const step = CRM_STEPS.find(s => `step:${s.key}` === filter)
  return !!step && (step.stages as readonly string[]).includes(stage)
}

const STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina',
  SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'Washington DC',
}
export const crmStateName = (code: string) => STATE_NAMES[code] || code
