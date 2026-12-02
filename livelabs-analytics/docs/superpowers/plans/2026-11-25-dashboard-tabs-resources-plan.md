# Dashboard Tabs and Resources Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the dashboard tabs easier to scan by priority and correct the shared customer-facing Resources menus.

**Architecture:** Keep existing page structure and dashboard behavior. Add inline decorative SVGs and priority data attributes to the duplicated dashboard tabs, apply reusable priority tint/accent styles, and keep the resource link copies and generated retirement content aligned with their source files.

**Tech Stack:** HTML, CSS, JavaScript, Python fragment generator, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-25-analytics-dashboard-refresh-design.md`

## Global Constraints

- Retirement label is exactly **Disable Now**.
- New Author Guide URL is exactly `http://livelabs.oracle.com/author-guide`.
- Resource labels are exactly **NoDoc**, **LiveLabs**, and **WMS**.
- Priority colors are red for Disable Now, amber for At risk of retirement, and green/teal for Top Performers.
- Preserve search, keyboard navigation, approval rules, and the 100-row table limits.
- Do not publish or deploy these local changes.

## Review Focus

- The root, dashboard, views, and search copies must show the same resource names and URL; assert each route in the existing browser test.
- The dashboard tab icon must be decorative to assistive technology; assert `aria-hidden="true"` while the tab keeps its accessible text label.
- Priority colors must map to the right tabs; assert each icon's computed color and its priority data attribute.
- Keyboard focus must remain visible after icon insertion; tab through the controls and assert the focus outline.
- At a 375 px viewport, all labels and icons must remain visible without horizontal overflow; check the rendered page at mobile width.

---

### Task 1: Add Priority Icons, Tints, and Consistent Customer-Facing Labels

**Files:**
- Modify: `assets/css/dashboard.css`
- Modify: `assets/js/dashboard.js`
- Modify: `assets/fragments/retire-now-content.html`
- Modify: `dashboard/index.html`
- Modify: `index.html`
- Modify: `search/index.html`
- Modify: `dev/scripts/build-public-review-fragments.py`
- Modify: `views/index.html`
- Test: `dev/tests/dashboard-table-cleanup.spec.cjs`

**Interfaces:**
- Consumes: existing `data-dashboard-tab` values: `retirement`, `at-risk`, and `performance`.
- Produces: each tab has `data-priority` (`urgent`, `warning`, or `positive`) and a `.dashboard-tab-icon` SVG; CSS supplies the matching tint and icon/selected underline color.

- [ ] **Step 1: Update the existing browser assertions**

In `dashboard-table-cleanup.spec.cjs`, expect **Disable Now**; assert each tab's priority value, decorative SVG, and computed icon color; assert all three shortened resource labels and the exact New Author Guide `href` on `/`, `/dashboard/`, `/views/`, and `/search/`.

- [ ] **Step 2: Run the focused test and confirm it fails**

Run from `dev/config`: `npm run test:browser -- dashboard-table-cleanup.spec.cjs`. Expect failures for the old tab label, missing priority icons/colors, and old resource labels/URL.

- [ ] **Step 3: Update all public-page menu copies and retirement labels**

Set the exact Resources URL and labels in `index.html`, `dashboard/index.html`, `search/index.html`, and `views/index.html`. Set the retirement tab, section heading, JavaScript fallback text, fragment content, and Python fragment generator to **Disable Now**.

- [ ] **Step 4: Add accessible priority icons and tint styles**

Add small inline SVGs with `aria-hidden="true"` and `focusable="false"`. Use red `#B42318` / `#FDF0EE`, amber `#925F00` / `#FFF4DC`, and green `#23704E` / `#E9F4ED` for icon/accent and pale tab tint respectively. Keep text high contrast; strengthen the selected tab's tint and underline without removing the visible focus outline.

- [ ] **Step 5: Run focused browser and responsive checks**

Run from `dev/config`: `npm run test:browser -- dashboard-table-cleanup.spec.cjs`. Expect all assertions to pass. Use keyboard navigation to verify the focus outline remains visible; inspect `/dashboard/` at desktop and 375 px widths and confirm no horizontal overflow or clipped tab labels.

