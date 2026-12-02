# Disable Now Merge and Column Guidance Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Restore the combined top-100 Disable now list, display trustworthy GitHub path update dates where available, and make Dashboard/Views table controls and headers easier to understand.

**Architecture:** Build a small public projection from the reviewed GitHub item history using exact LiveLabs ID, WMS ID, type, and complete item-path checks. Keep those dates display-only. Merge confirmed P1 rows with Analytics retirement candidates in the Dashboard renderer, then apply shared filters, column labels, alignment, and accessible header help.

**Tech Stack:** Existing JavaScript, HTML, CSS, Python/JSON data tools, and local static server.

**Spec:** `docs/superpowers/specs/2026-11-25-disable-now-table-and-column-guidance.md`

## Global Constraints

- The public table shows at most 100 unique LiveLabs IDs.
- Include all 79 current confirmed P1 items, then fill from highest-priority Analytics retirement candidates.
- P2/P3 findings alone do not qualify an item for Disable now.
- GitHub update dates are display-only and do not make score freshness verified.
- Preserve existing worktree changes and do not deploy.

## Review Focus

- Repeated LiveLabs IDs across P1 and retirement candidates appear once.
- The list keeps every confirmed P1 row and fills remaining slots with Analytics candidates.
- Unknown or stale GitHub mappings never produce a displayed date.
- Empty Admin status data leaves a working Status filter with an unassigned option.
- Header help does not break sorting, keyboard access, or responsive table layout.

---

### Task 1: Project verified GitHub path dates

**Files:**
- Create: `dev/scripts/build-github-workshop-update-projection.py`
- Create: `assets/data/github-workshop-update-dates.js`
- Modify: `assets/js/dashboard.js`
- Modify: `assets/js/author-report.js`
- Modify: page script references on Dashboard, Views, and search detail pages

- [x] Build the public date map from `github-item-history.jsonl`; require complete path history and exact current LiveLabs ID, WMS ID, and type matches; accept the capture’s explicit latest-item commit field when the changed-file list is empty.
- [x] Use the latest item's commit committer date; retain capture/source dates and source hash in the projection metadata.
- [x] Keep the projection display-only; use “Not available” where there is no qualifying item-path date.
- [x] Verify the screenshot record (LiveLabs ID 3854) displays 2026-04-03 and that an unmapped item has no invented date.

### Task 2: Restore the merged Disable now top 100

**Files:**
- Modify: `assets/js/dashboard.js`
- Modify: `assets/fragments/retire-now-content.html` or its generator if needed

- [x] Build the union of confirmed P1 records and Analytics retirement-review candidates, keyed by LiveLabs ID.
- [x] Preserve all confirmed P1 records, then add the highest-priority retirement candidates until the distinct set reaches 100.
- [x] Keep P2/P3 findings in priority scoring for candidates without letting them qualify records alone.
- [x] Remove the Action column and state the merged-list rule in the score explanation.

### Task 3: Improve filters, labels, and table guidance

**Files:**
- Create: `assets/js/table-header-help.js`
- Modify: `assets/css/tables.css`
- Modify: `assets/js/dashboard.js`
- Modify: `assets/js/views.js`
- Modify: `assets/js/contact-fields.js` or its callers
- Modify: Dashboard and Views page script references

- [x] Reduce the table search field width and add an Admin-backed Status filter after Content type.
- [x] Rename the visible contact header to Additional contact and center Views cells/headers.
- [x] Add accurate, plain-language, keyboard-accessible help for all customer-facing table columns on Dashboard and Views.
- [x] Explain the Review priority score and provisional evidence in its column help.

### Task 4: Review the local preview

- [x] Keep the existing local server running or start it with the project launcher.
- [x] Confirm Dashboard, Views, the Admin state API, and the GitHub date projection return successfully.
- [x] Inspect the merged row count, filters, header help, contact label, Views alignment, and update dates in the rendered page.
- [x] Report the local review URL and any source-coverage limits.
