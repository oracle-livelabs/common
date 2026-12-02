# Disable Now and Table Guidance

**Status:** User requested local implementation on 2026-11-25

## Disable Now membership

Show at most 100 distinct public records. Include every confirmed, scorable P1 item first, then fill remaining slots with the highest-priority Analytics retirement-review candidates. Deduplicate by exact LiveLabs ID. P2/P3 findings may raise a retirement candidate's review priority, but a P2/P3 finding alone does not put an item in Disable now. Admin approval remains necessary before disabling content.

The current source snapshot has 79 confirmed P1 items and 317 Analytics retirement-review candidates, with 14 items in both sets. The union has 382 records; the visible table stays capped at 100.

## GitHub update dates

Display the latest commit committer date on the exact mapped workshop path when the captured history has a complete item path and the current LiveLabs ID, WMS ID, and content type match. Use the capture's explicit latest-item commit date even when the changed-file list is empty. The 12 Nov capture supports 572 of 889 public records. Keep the capture date and source inventory date with the projection. Do not treat a path commit as proof of a substantive content update or use this display-only projection to make update age scoreable.

## Table controls and columns

- Remove the Action column from customer-facing Dashboard tables.
- Label the contact column **Additional contact**.
- Center Views values and headings.
- Place a dynamically populated Status filter after Content type; read review, in-review, and retirement statuses from the Admin dashboard state.
- Reduce the Search this table field width while keeping it first in the filter row.
- Add a keyboard-accessible help icon and plain description to each customer-facing table column on Dashboard and Views pages.
- Explain Review priority as a 0–100 score: low demand (35 points), content age (25), P1 (22), P2 (10), P3 (5), and missing main author (3). Higher values mean review sooner; incomplete evidence keeps the result provisional.

## Boundaries

- Preserve existing dirty work and do not publish or deploy.
- Keep the 100-row list limit and the full portfolio search.
- Keep GitHub display dates separate from the score's verified freshness input.
- Leave Admin statuses unset; the filter becomes populated when Admin data has statuses.
