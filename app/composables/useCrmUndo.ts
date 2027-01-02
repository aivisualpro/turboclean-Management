import { toast } from 'vue-sonner'

/** "Saved … Undo" for an activity written down on Today or on a dealer's page. */
export function useCrmUndo() {
  const { updateDealership, updateInteraction } = useCrmDealerships()
  const { version: timeVersion } = useCrmTime()

  /**
   * Takes the activity out of the history (voided, as everywhere in the CRM), opens the steps it had closed
   * again and puts the stage back.
   */
  async function undo(dealershipId: string, saved: { interactionId: string, closed: string[], stageBefore?: string | null, revisitDate?: string | null }) {
    for (const id of saved.closed) await updateInteraction(dealershipId, id, { nextActionDone: false })
    await updateInteraction(dealershipId, saved.interactionId, { voided: true, voidReason: 'Undone right after saving' })
    if (saved.stageBefore) await updateDealership(dealershipId, { stage: saved.stageBefore, ...(saved.revisitDate ? { revisitDate: saved.revisitDate } : {}) })
    timeVersion.value++
  }
  function savedToast(title: string, description: string | undefined, back: () => Promise<any>, after: () => any) {
    let used = false
    toast.success(title, { description, duration: 9000, action: { label: 'Undo', onClick: async () => {
      if (used) return
      used = true
      try { await back(); toast.success('Undone') } catch (e: any) { toast.error(e?.data?.statusMessage || 'Could not undo all of it. Check the dealer’s history.') } finally { await after() }
    } } })
  }
  return { undo, savedToast }
}
