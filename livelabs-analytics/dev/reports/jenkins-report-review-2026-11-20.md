# Jenkins report reconciliation — 2026-11-20

## Decision

The 2026-11-19 Jenkins run is integrated into a private read-only Admin archive and into a reviewed, exact-LiveLabs-ID static release candidate. The run is **failed**, so its 631 failed checks remain visible as QA findings; integration does not mean the report passed. The current dashboard overlay contains only current-run evidence for exact public-ID matches. Prior, grouped, and absent evidence is classified below rather than being presented as current.

## Source comparison

| Retrieved report | Jenkins run | Catalog items | Run checks (pass / fail) | Item-level check sum | Public exact-ID coverage |
|---|---|---:|---:|---:|---:|
| 12 Nov folder | 15 Oct revised run | 918 | 3,556 / 637 (4,193 total) | 4,192 | Historical baseline only |
| 18 Nov folder | 17 Nov run | 922 | 3,131 / 614 (3,745 total) | 3,744 | 849 / 889 |
| 20 Nov folder | 19 Nov run | 923 | 3,119 / 631 (3,750 total) | 3,749 | 850 / 889 (95.6%) |

All three supplied report exports have a one-check difference: run totals contain one additional passed check that cannot be assigned to a catalog item. Each item’s own check count reconciles to its embedded checks. The report does not include an independent findings CSV; the 1,286-row Admin CSV (439 no-issue rows plus 847 issue rows) is generated from the JSON and is not independent confirmation.

## What changed since 17 Nov

- The new report adds exact LiveLabs ID **4388**; no exact ID from the prior run disappeared.
- Among 918 shared exact IDs, 49 issue/status summaries changed. Nine changed pass/fail state: seven pass-to-fail and two fail-to-pass.
- Run-level failures increased from 614 to 631 (+17); passed checks decreased from 3,131 to 3,119 (−12); total checks increased by five.
- Embedded finding occurrences increased from 2,653 to 2,703 (+50). Stale PAR link occurrences increased by 48, incomplete PAR-scan occurrences by 3, and broken visible image occurrences decreased by 1. Other embedded occurrence totals were unchanged.
- The source run is marked failed. It reports 631 failed of 3,750 checks; the package preserves those findings and does not label the run healthy.

## Public-record coverage and remaining gaps

| Evidence class for 889 public records | Count | Treatment |
|---|---:|---|
| Exact ID in 19 Nov run | 850 | Included in the current-run dashboard overlay |
| Exact ID only in 15 Oct revised run | 6 | Historical evidence remains in the supplied prior report; not substituted for current-run status |
| ID appears only in grouped multi-ID evidence | 9 | Not attributed to individual records |
| No item in any of the three supplied runs | 24 | No Jenkins evidence available |

The six historical-only IDs are `3742`, `3927`, `4005`, `4201`, `4495`, and `4483`; their exact-ID statuses and finding summaries are preserved in `dev/reports/jenkins-historical-exact-id-evidence-2026-11-20.json`. The nine grouped-only IDs are `725`, `870`, `3605`, `3669`, `3794`, `3940`, `4252`, `4267`, and `4358`. The 24 without prior evidence are `625`, `696`, `3396`, `3411`, `3683`, `3607`, `3938`, `3971`, `4074`, `4081`, `4238`, `4470`, `4473`, `4478`, `4449`, `4454`, `4455`, `4457`, `4451`, `4467`, `4482`, `4488`, `4486`, and `4499`.

The six older exact-ID results can be inspected as history, but carrying their status into the current overlay would make stale QA look current. The nine grouped IDs need Jenkins output with one ID per item (or a source-owner reconciliation). The 24 unreported IDs need a future Jenkins run that includes them. These gaps cannot be truthfully filled from the supplied reports.

Outside the public cohort, 16 exact Jenkins IDs are absent from the current full inventory: `21`, `22`, `41`, `42`, `101`, `181`, `201`, `221`, `222`, `341`, `361`, `362`, `381`, `483`, `4582`, and `4583`. The current preview also records 49 unmatched QA rows; the merge preview has no ambiguous one-to-one assignments after grouped rows are excluded.

## Data-integrity boundaries

- Source JSON: `analytics_update_directory/4.jenkins_reports/jenkins_report_retrieval_date_20-11-2026_time_3_00_pm/livelabs-qa-catalog-results-20261119T114409Z.json`.
- Source SHA-256: `19e06261e73cfb8c1190e505163bac185f9354e4bfa318dbf61870ed7bd54a1e`.
- The private archive is `943a3788e49555f9f4474b4446d3b455fc5504d40955ade8a3bf313fc94935f9` under `.private/admin/jenkins-reports/`; it is local/Admin data and must not be uploaded as part of the static tenancy bundle.
- `dev/reports/dashboard-state-jenkins-2026-11-20-preview.json` is explicitly a reviewed preview (`adminApplied:false`). It contains 850 latest-run, exact-ID public overlay entries and keeps the WMS source fields unchanged.
- Nineteen exact matches differ in content type across Jenkins and the full WMS inventory: 17 WMS values are `Unknown`; public IDs `4474` and `4450` say Workshop in WMS and Sprint in Jenkins. The WMS values were not overwritten.

## Release verification

The reviewed static candidate is `dev/releases/2026-11-20-reviewed-candidate-r8` (release ID `2026.11.20-a7db6f060aee5599`). The exact-package browser check passed **6/6** checks, including Jenkins projection delivery, baseline retention for invalid QA, mobile overflow, and browser-script errors.

Strict internal-authenticated Object Storage preflight is **not ready**: 17 checks passed, 0 warnings, and 3 promotion gates failed: `governance_snapshot_verified`, `retirement_outputs_verified`, and `wms_publication_sources_verified`. See `dev/reports/object-storage-preflight-2026-11-20-r8-final.json`. The manifest still identifies WMS source data dated 12 Nov, Views data dated 11 Nov, and older GitHub inventory/update evidence; this Jenkins refresh did not refresh those upstream sources.

## Next data actions

1. Request an item-level reconciliation for the extra run-level passed check.
2. Have Jenkins emit one exact LiveLabs ID per catalog item for the nine grouped-only public records.
3. Include the 24 currently unreported public IDs in a future run.
4. Validate the two public type conflicts against WMS, without changing WMS fields from Jenkins evidence.
5. Close the three strict preflight gates and refresh/reconcile the WMS, Views, and GitHub source snapshots before tenancy promotion.

**Assessment:** Jenkins data is integrated and safely scoped, and the static candidate passes the packaged browser checks. Dataset coverage is not complete and the current Jenkins run has failures. The release is not ready for tenancy until the three promotion gates are verified and the data owners resolve the open reconciliation items.


Local review candidate: `http://127.0.0.1:4181/dashboard/` (Views: `http://127.0.0.1:4181/views/`). This local server serves the reviewed static candidate; it is not a tenancy deployment.
