# ZRZ OPS CRM  /  Design handoff for Adil

These are proposed desktop layouts. All screen examples use illustrative data. Do not seed production from them. Keep existing permissions, IDs, history, saved views, links, metrics and export formats. Use the current backend as the source of truth. These mocks show the main states, not every dialog or validation rule.

## First release • Screens 01–03 and 06

At 8:15 Shams should see the next due task, find a dealer by typing part of a name or phone number, read the last meaningful interaction, log a call and schedule the next visit without switching tabs. Keep the current territory filter visible. Search across territories with an explicit scope change. Return to the same row, filters and scroll position.

1. Open Today on CRM entry. Show appointments near their start time, then overdue and due work. Keep research backlogs out of the urgent queue. Show an empty state with a link to ready prospects. Preserve Mark done and Reschedule. Use the selected user's goals, or label team totals explicitly.
2. Keep search at the top of every page. Slash focuses search outside inputs. Arrow keys select and Enter opens. Show city, state, group and contact role to distinguish similar names. Keep only four data columns and Open on desktop. Use the existing column chooser for custom views. Never overwrite saved configurations.
3. On dealer open, show the contact and latest interaction beside the activity editor. Clicking Call must not log a completed call. A standalone Note needs only text. Default time to now and user to self. Let users change both. Show call outcomes only for calls. Preserve all 18 activity choices under More. Derive connected call from outcome without double counting. Preserve won/lost confirmation and existing stage rules.
4. Offer Save and Save & open next. Save activity and dated follow-up together, prevent duplicate submission, refresh Today and goals from confirmed data. If saving fails keep the draft and highlight the error. Warn before discarding. Never create a task merely by viewing a record. Return to the queue when it ends.

## Existing destinations → proposed navigation

- CRM Dashboard → Today for personal progress. Move full activity, funnel, results, efficiency, definitions, team comparisons and time periods to Reports / Overview.
- Today → Today. Keep meetings, callbacks, revisits and due follow-ups in one sorted list. No next step, stale, research, no activity and ready-to-contact lists become dealer filters.
- Dealership → Dealers. Preserve stage, source, owner, geography, route, territory, brand, group, next step, last touch, audit, contacts, added date and activity conditions. Keep smart views. More holds quick edit, columns, bulk actions, imports and tools. Keep archive and permanent deletion separated behind permissions and confirmation. Do not display destructive controls beside Log activity.
- Dealer record → Overview, History, Emails, Pipeline, Contacts, Audits. Keep record changes separate from conversations by default. Keep contact verification, custom titles, source details, time spent, timer, outcome, reminders, stage history export and existing required fields. New dealer defaults should be editable. Preserve earlier audit snapshots.
- Pipeline, Won deals, Lost deals → Pipeline tabs with existing owner/date filters, reopened losses, undone wins, CSV, timing and original stage definitions. Preserve all stages even if visually grouped. Contract-specific fields in the examples need backend confirmation.
- Email → Replies first. Keep unmatched and classification queues, sent search, template versions, subject tests, AI design, campaigns, settings and sender fields. Put experiments under Performance. Settings retains sender, reporting, delivery and inbox placement. Preserve sequence tracking, preview, send confirmation and reply attribution. Never auto-send. Disable misleading merge values when source data is incomplete.
- Goals → progress first, then daily editor, history and settings. Six activities by seven days currently mean 42 inputs. Show one day at a time with an explicit copy option. Retain full matrix, weekend controls, history-based suggestions, shared vs personal, working hours and weights. Preview affected days before copying.
- Time & ROI → Reports / Time & ROI. Timer stays globally accessible. Keep manual duration and dealer association, categories, time entries, weekly hours and cost of travel time.
- Analytics → Reports / Analytics. Show a single breakdown at once. Keep every segment and email dimension, date scope and CSV. Preserve denominator definitions and attribution. No extra totals across overlapping groups.
- Data quality → Tools. Include duplicates, missing fields, CSV mapping and update preview, backups, change history and 30-day trash. Keep search by base location/radius, discovery history, scan batches and per-dealer URL checks available from Dealers too.
- Project Management and Automations stay accessible through Switch workspace. This proposal concerns the CRM only.

## Release 2 • Screens 04–10 and 19–22

Implement creation, contacts and timeline, then the audit-to-draft path. Keep new and used counts separate. Show unknown for an empty denominator. Warn about outdated, partial or failed crawls. The example 24/120 used plus 4/80 new gives 28/200 overall. Show the denominator and date before drafting. Resolve tokens from the existing template field picker. Verify real token names against production. Review recipient, subject, audit and messages before sending.

## Release 3 • Screens 11–18

Move reporting and administration after daily work is tested. Keep all current routes as aliases. Compare old and new counts for the same user, time zone and dates before rollout.

## Layout and acceptance

PNGs are 2x. Implement at 1136 × 800 CSS pixels, with a 184px rail, 30px gutters, 16–18px body copy and 42–46px controls. Navy #10243C, action #2159D4, background #F3F6FA. Use text with color, visible keyboard focus and real accessible icons. Collapse the rail below 1050px. Below 900px stack dealer context above the form, use cards for rows, keep Save visible and support zoom. Do not shrink text to fit.

Test with Shams using a sandbox. Find an existing dealer, log a voicemail and schedule tomorrow's call in under 30 seconds. Confirm one timeline entry and one task. Repeat for note-only and no-contact cases. Verify cancel, failure recovery, undo, keyboard navigation, long names, empty states and permissions. Confirm zero horizontal scrolling in the default list. Measure before and after.
