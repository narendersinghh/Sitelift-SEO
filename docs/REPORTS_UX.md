# Monthly reports: UX review and plan

Review of the report flow as it was in December 2026 (reports list, the six-step builder with the live preview,
downloads and the saved-report viewer), run in the browser at 1366 px and 390 px with the admin account and the
Digital Nil test project.

## Problems found

**Reports list**
1. A plain table of text (month, title, profile, design name, tone, date). Nothing shows what a report looks like.
2. A half-finished report is only kept in memory: a reload or a closed tab loses it.
3. One way to start: "Create report" always opens the six-step wizard on step 1, even when last month's settings would do.

**Builder**
4. Too many clicks to a good report: six steps, and the data is only built after "Next" on step 1. A new report copies
   only sections, order and rows per table from the last report; tone, design, branding overrides, company profile,
   PDF layout, client name and metric choices start from scratch every month.
5. No presets apart from "Research report" (on the Sections step, and only when research data exists).
6. Thin status: "Building data" only appears inside the Next button; a failed build has no Retry; the preview column
   stays empty during the build.
7. "Unsaved changes" is the only save state: no autosave, no time of the last save, no undo. A wrong preset, "Reset
   sections" or AI rewrite can only be undone field by field.
8. The preview is not tied to what you edit: switching a section on or moving it does not show where it is.
9. Section rows have small arrow buttons, drag handles hidden on phones, no keyboard shortcut to move a row, and moves
   are not announced to screen readers.
10. At 390 px the preview is a modal dialog: you cannot see a change and the preview together.
11. Write with AI shows one "Writing..." with no progress; "Create report" is offered on step 1 before anything was
    built or checked.
12. Many helper lines and badges use 10 to 11 px text (below the 12 px minimum of the app UI).

**Business profile ("Analyze with AI")**
13. In the project editor the button was disabled with only a tooltip when AI was not set up, so a click did nothing.
14. The AI call ran only from the browser; the page's Content-Security-Policy blocks any custom AI endpoint.
15. A website that blocks bots (403, firewall, timeout) stopped the whole analysis with one error line.

## Proposed flow

1. **List**: report cards with a design thumbnail, month with status pills right after it, title, tone and date, and
   quick actions (View, Edit, Download, More). A Cards / Table switch keeps the dense table for long histories. A draft
   in progress is shown at the top with Continue and Discard.
2. **Two ways to start**: "Quick create" builds a complete report for the last full month with the settings of the last
   report (or the defaults) and opens it on Review & edit; "Create report" opens the builder step by step.
3. **Smart defaults and presets**: a new report copies the last report's sections, order, rows, tone, design and
   branding overrides, company profile, PDF layout, client and "prepared by" names and metric choices (never last
   month's commentary, edits or title). Setup says which report the settings came from and can start from the
   defaults instead. Presets (Full monthly, Executive summary, Positive, Research report) set sections and tone in one
   click.
4. **Status you can see**: a status strip shows the data build, errors with Retry and the save state ("Draft saved
   14:02 on this device", "All changes saved"). The data build starts on its own once the month is known, so the
   preview fills in while you work on Setup.
5. **Autosave and undo**: the draft is written to this browser after every change and survives a reload or a closed
   tab; the list offers to continue it. Saving the report stays an explicit action. Undo and Redo (buttons, Ctrl+Z and
   Ctrl+Shift+Z outside text fields) cover settings changes, presets, AI rewrites and inline edits.
6. **Preview in sync**: sticky next to the steps from 1280 px; selecting or moving a section scrolls the preview to it.
   Below 1280 px an "Edit / Preview" switch swaps the panel in place (no dialog).
7. **Sections**: 32 px arrow buttons, Alt+Arrow keys to move the focused row, moves announced to screen readers,
   "Show all" and "Hide all", hidden sections (module off, no data) explained.
8. **Business profile**: the Analyze button always works: a missing AI setup is explained inline with a link to
   Settings, AI; progress shows (reading the website, asking the AI); when the site cannot be read the profile is
   written from the name, domain and Search Console signals and the screen says so; AI calls go through a server relay
   when the browser cannot reach the provider.

## Why

Most agencies make the same report for the same client every month. The fastest correct path is "same as last month,
new data": one click, then a check on Review & edit. The step-by-step builder stays for the first report and for
changes. Autosave and undo remove the fear of losing work, which makes presets and AI rewrites safe to try. Visible
status and errors with Retry remove the "nothing happens" moments. The in-place preview switch keeps phone users in
context.
