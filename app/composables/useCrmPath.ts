/**
 * The CRM has two views side by side: the earlier one at /crm/… and the new one at /crm/new/….
 * Components used by both write their links as `crmPath('/crm/…')`, so a click stays in the view it was made in.
 */
export function crmPath(path: string): string {
  const here = (useNuxtApp().$router as ReturnType<typeof useRouter>).currentRoute.value.path
  return here === '/crm/new' || here.startsWith('/crm/new/') ? path.replace(/^\/crm\/(?!new(?:\/|$))/, '/crm/new/') : path
}
