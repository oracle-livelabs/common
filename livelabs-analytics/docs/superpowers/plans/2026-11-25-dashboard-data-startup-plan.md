# Local Dashboard Data Startup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the ordinary local launcher start SQLite with a writable temp directory so dashboard state and QA-backed rows load reliably.

**Architecture:** Keep dashboard eligibility and database queries unchanged. `dev/scripts/start-local.ps1` creates an ignored temp folder under `dev/logs`, temporarily sets `TEMP`, `TMP`, and `SQLITE_TMPDIR` while it launches the Python service, then restores its own environment.

**Tech Stack:** PowerShell, Python 3, SQLite, HTTP smoke checks.

**Spec:** `docs/superpowers/specs/2026-11-25-analytics-dashboard-refresh-design.md`

## Global Constraints

- Use a writable temp directory under ignored `dev/logs`.
- Pass the same temp directory through `TEMP`, `TMP`, and `SQLITE_TMPDIR` to the service process.
- Keep existing Admin approval and urgent-P1 eligibility unchanged.
- Do not publish or deploy these local changes.

## Review Focus

- A temp path containing spaces must work; exercise the actual launcher from the current Windows workspace.
- An already healthy server must still pass the launcher's current-app check without being restarted.
- An API startup error must fail the health check rather than mark an empty dashboard as healthy; reproduce the old empty API reply and confirm the launcher does not print a success message.
- The applied QA merge sort must complete with the launcher's temp environment; check the API response and stderr log for the former SQLite error.
- The launcher must restore its own environment after `Start-Process`; compare the parent process variables before and after invocation.

---

### Task 1: Give the Local Service a Writable SQLite Temp Directory

**Files:**
- Modify: `dev/scripts/start-local.ps1`

**Interfaces:**
- Consumes: the existing `$projectRoot`, `$logs`, and `Start-Process` flow.
- Produces: a child server process with writable `TEMP`, `TMP`, and `SQLITE_TMPDIR` values; no change to the server API.

- [ ] **Step 1: Reproduce the existing startup failure**

Stop the verified process listening on port 4175, if it is still PID 16164. Run `dev/scripts/start-local.ps1` with the ordinary inherited environment and no manual temp overrides. Confirm the API probe fails with the SQLite temp-file error already observed on the old launcher.

- [ ] **Step 2: Set the writable child-process temp environment**

Create `dev/logs/temp`, save the current launcher values of `TEMP`, `TMP`, and `SQLITE_TMPDIR`, set all three to that directory immediately before `Start-Process`, and restore the parent values in `finally` after the child has been created.

- [ ] **Step 3: Verify a fresh ordinary launch**

Stop only the verified listener on port 4175. Snapshot the parent `TEMP`, `TMP`, and `SQLITE_TMPDIR` values, then run the launcher without temp overrides. Expect its success message with the service PID, HTTP 200 from `/` and `/api/dashboard-admin-state`, valid JSON, no `unable to open database file` in the new stderr log, and unchanged parent environment values.

- [ ] **Step 4: Verify the healthy-server path**

Run the launcher a second time while the new service is healthy. Expect the “already running” message and verify the listener PID is unchanged.

- [ ] **Step 5: Verify dashboard data rendering**

Open `http://127.0.0.1:4175/dashboard/`. Confirm the public total, QA metrics, and eligible rows load; confirm the retirement queue still follows its saved-approval or urgent-P1 rules.

