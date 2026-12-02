# Jenkins report reassessment — 2026-11-19

## Decision

The 17 November report is now applied in Admin and included in a local, public-cohort static projection. The active Admin merge `65605203861c7ae5b654ea2d64ee38c6` was read back and its 902-record full-inventory overlay exactly matches the regenerated exact-ID projection. The static release includes only public exact-ID matches, excludes grouped IDs, and keeps the run's failed status visible.

## Data sources

- Canonical Analytics inventory: 2,334 records, WMS snapshot 2026-11-12.
- Public/published projection: 889 records, generated from that same WMS snapshot.
- Dashboard views workbook: retrieved 2026-11-11; all six view sections were integrated. The period boundaries and Last Week semantics remain unconfirmed.
- Jenkins source: `livelabs-qa-catalog-results-20261117T105742Z.json`; SHA-256 `2f7d110e984acf1822e157c65bd3fc5b4f3d72687f559932e98db2501a479162`.
- Static state candidate: `dashboard-state-jenkins-2026-11-19-applied.json`; SHA-256 `9c954606f5ec64c753835836229a59e2bbfc7fca78463e9dc37bf683987950e9`.

## Jenkins run and mapping

- Run `2026-11-17T10-57-42-021Z` finished with **failed** status: 3,131 checks passed and 614 failed out of 3,745. No new checks were executed by the report revision/import.
- The source contains 922 catalog items. Four items contain grouped LiveLabs IDs and are excluded. The remaining 918 items are eligible for exact-ID mapping.
- Exact-ID preview matches: 902 Analytics records across the 2,334-record full inventory; 849 records in the public projection. The static overlay therefore covers 849/889 public records (95.5%). Forty public records have no matching Jenkins item. Fifty-three matched full-inventory records are outside the public projection and are not included.
- The preview has zero ambiguous QA rows. Its 849 public overlay entries include 828 scoreable entries, 18 with inspection unavailable, and 3 unexplained failures. The score-validity policy excludes unavailable or unexplained Jenkins evidence from score blending.
- The 16 unmatched report catalog items expand to 49 unmatched test rows in the merge preview. They remain outside the static overlay.

## Evidence limits and release state

- The JSON embeds item issue summaries, but no same-run detailed findings export was supplied. The item-level test counts sum to 3,744, one fewer than the run total of 3,745; the report also has 877 check-level category entries. The static projection uses the report's embedded item summaries and does not claim a reconciled per-finding export.
- The current static projection is bound to the public inventory SHA-256 and the 2026-11-12 snapshot date. It does not include the private 2,334-record inventory or Admin database.
- Do not describe the Jenkins report as passed or current live QA. It is failed QA evidence from 17 November, and no new checks ran. The verified 19 November Admin merge supersedes the earlier 15 October active merge.
- The latest WMS and views data are integrated, but WMS publication sources disagree (1,754 Published IDs in Primary versus 1,738 rows in the Published route: 22 Primary-only and 6 route-only). Tags and classifications remain dated 2026-09-28. GitHub history was collected 2026-11-12 against a 2026-09-28 inventory, so GitHub freshness is not established for the current cohort. Retirement outputs and view-period definitions remain unverified.
- This artifact is suitable for local release-candidate review only. Tenancy promotion remains blocked on the governance, WMS reconciliation, views/retirement, and strict browser/preflight gates. No upload or deployment was performed.

## Reproducible local export

```powershell
python -X utf8 dev/scripts/export-reviewed-jenkins-preview.py `
  --analytics-snapshot 8da3e38eb214979ece1511c413fa730f684582fa3107f9e5be58f1cbc297e657 `
  --qa-snapshot 81a429d3b72824d4e7568d2674c3df1a70550de3ce87ad0d3008a08112fb58f8 `
  --output dev/reports/dashboard-state-jenkins-2026-11-19-applied.json
```

