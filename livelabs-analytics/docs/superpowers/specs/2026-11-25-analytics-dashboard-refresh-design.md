# LiveLabs Analytics Dashboard Refresh

**Status:** Approved by user on 2026-11-25  
**Date:** 2026-11-25

## Problem

The local dashboard API can fail while SQLite sorts the applied QA merge because the server inherits a Windows temp directory that is not writable in this runtime. That failure leaves QA-backed metrics unavailable and can make the customer-facing tables appear empty. The Resources menu also has outdated labels and an incorrect New Author Guide destination. The three dashboard tabs need clear priority cues.

## Design

1. Update `dev/scripts/start-local.ps1` to create an ignored writable temp directory under `dev/logs` and pass it to the server process through `TEMP`, `TMP`, and `SQLITE_TMPDIR`. Restore the launcher process environment after starting the child.
2. Keep the existing Admin approval and urgent-P1 rules for **Disable Now**. Do not manufacture approval records or broaden queue eligibility to make rows appear.
3. Label the retirement tab and section **Disable Now**. Add small inline SVG icons to all three tabs. Give each tab a pale priority tint and matching icon: red for Disable Now, amber for At risk of retirement, and green/teal for Top Performers. The selected tab gets a stronger tint and colored underline; text remains high contrast.
4. On the shared public-page menus, link **New Author Guide** to `http://livelabs.oracle.com/author-guide` and label the other resources **NoDoc**, **LiveLabs**, and **WMS**.

## Boundaries

- Preserve the public inventory and each table's existing eligibility, search, and 100-row limits.
- Do not publish or deploy these local changes.
- Keep unrelated existing worktree changes intact.

## Review checks

- Start the local server with the ordinary launcher and no manually injected temp variables; confirm the page and `/api/dashboard-admin-state` return HTTP 200 and the dashboard data renders.
- Confirm all three tabs show their names, icons, and semantic colors, including keyboard focus and the mobile layout.
- Confirm the exact New Author Guide URL and shortened resource labels in each shared menu.
- Run the focused dashboard table and launcher checks requested for this change.
