# Jenkins reports in Analytics Admin

## Implementation plan

1. Compare Marco-03/common main at `84f5ffd2e3acb2f715782b80c94ed670680d151c` with the local QA pipeline and renderer.
2. Preserve the canonical project, source inventory and original report files. Keep any already reviewed public overlay as immutable release evidence. Vendor only the pinned renderer and its direct dependencies.
3. Rebuild saved JSON exports into a private, versioned report archive. Keep upstream report search, filters, pagination, issue guidance, downloads and retest selections.
4. Add authenticated Admin navigation and report delivery. Apply Redwood styling separately from the upstream renderer.
5. Support rich JSON import without assigning grouped evidence to unrelated IDs. Keep live Jenkins execution visibly unavailable until configured.
6. Verify source preservation, identity checks, access controls, rendering and local HTTP service.

## Source comparison

The referenced branch was at the commit above, dated 23 October 2026. Generated report files are ignored by Git; the repository contains implementation code, not a newer test run.

Compared with the local QA checkout, this branch adds a retest channel and selection payload, queues builds without aborting the active build, checks all content links by default, limits retained traces to retests, and removes temporary execution artifacts after publication. Its generated-test paths differ from the local coverage-gated test layout. Copying its Jenkinsfile over the local pipeline would remove local coverage gates, so the pipeline is not replaced.

The report renderer adds issue audience/priority, actionable source locations, affected links, reproduction and repair guidance, complete JSON and detailed findings exports, shared retest selection and Jenkins run tracking. The integration pins those renderer dependencies under `dev/vendor/marco-qa`; route, theme and archive adaptations live outside that copy.

## Data boundaries

Three saved runs are available: the revised 15 October run, the 17 November run, and the 19 November run. The newest source is `livelabs-qa-catalog-results-20261119T114409Z.json`, run ID `2026-11-19T11-44-09-536Z`, SHA-256 `19e06261e73cfb8c1190e505163bac185f9354e4bfa318dbf61870ed7bd54a1e`. It completed with failed status: 3,119 passed and 631 failed out of 3,750 run-level checks.

The current Analytics snapshot contains 2,334 full-inventory records and 889 public records, from the 2026-11-12 WMS snapshot. Exact LiveLabs ID matching connects 903 report items to full inventory and 850 to the public cohort. Four report items group multiple IDs and are excluded. The 39 public records without current-run exact-ID evidence are classified as six historical-only, nine grouped-only, and 24 with no item in any supplied run. The 17 November exact-ID set is fully retained in the 19 November report; ID 4388 is newly covered.

The raw report includes 847 item-level issue entries. The Admin builder's generated `finding-results.csv` reproduces those 847 entries and their category rows from the same JSON; it is not an independently supplied export. The run-level count has one more passed check than the sum of item-level checks (3,750 versus 3,749). The same one-pass discrepancy appears in the older supplied runs, and the export does not identify an item for it. The reviewed dashboard preview keeps the 19 November run only and leaves prior, grouped, and absent records outside its current-run overlay.

Nineteen exact-ID matches have WMS/Jenkins type differences: 17 full-inventory records have WMS type `Unknown`, and two public records (4474 and 4450) are `Workshop` in WMS but `Sprint` in Jenkins. Seven raw title differences normalize to identical text after whitespace cleanup. Jenkins types remain separate QA evidence; they do not overwrite WMS fields. Sixteen report IDs have no matching current full-inventory record and remain unmatched.

The report archive is private local Admin data. It is not included in the static Object Storage bundle. The public static bundle can include the separately reviewed, public-cohort exact-ID overlay, but it cannot serve the full report or Admin review history.

Rebuilding the report does not refresh WMS, dashboard views, or GitHub source snapshots, and does not execute QA checks. The 19 November Jenkins run is failed evidence, not a pass/release signal.

## Current integration

Open `/admin/jenkins` for the latest full report; `/admin/jenkins/history` selects saved runs. Both the full report and its retest list now receive the shared Admin sidebar at response time, without an iframe. The archived HTML remains immutable. CSP hashes and gzip output are derived from the served document. The report keeps upstream search, status/priority filters, 25/50/100-row pagination, expandable findings, exact lab links, developer evidence, CSV/JSON downloads and Retest List selection. Selections persist in the protected Admin database. Payload download/copy supports a manual QA-script handoff. Live Jenkins execution and protected PAR resolution are explicitly unavailable; no job submission is simulated. Missing binary attachments are omitted while all 638 recorded error/step entries are retained.

The original renderer files are unchanged. An adapter redirects navigation into Admin, isolates review storage, adds the authenticated review-list bridge, validates run IDs before HTML generation, and applies a separate Redwood stylesheet. Report routes require an Admin session, deny arbitrary files, and authorize only the generated inline scripts through CSP hashes. List changes require the existing Origin and CSRF checks.

The Admin no longer provides Jenkins import, record reconciliation or merge controls. The Jenkins Admin page serves saved reports and retest lists only. The dashboard reads the separately reviewed exact-ID overlay packaged with a static release; creating or changing that projection is outside the Admin UI.

Rebuild a newly received export without executing checks:

```powershell
python dev/scripts/build-jenkins-report.py --source "C:/path/to/catalog-results.json"
```

The builder pins upstream dependencies, hashes the source and adapter, and adds a private immutable report version. The current report HTML is 18.94 MB including diagnostic evidence, transferred as 1.10 MB with gzip. The complete JSON download is about 63.12 MB (4.72 MB with gzip). Older intermediate builds from this implementation are archived outside the project under the task artifacts; the supplied export remains untouched.

## Validation and remaining setup

The report integration was validated with an isolated authenticated test database and saved report, without changing the user's credentials or archived review state. Search, issue details, Retest List selection and JSON payload download were exercised. The main local service serves `/dashboard/` and the protected `/admin/jenkins` route.

Remaining deployment work: resolve the 19 November run count discrepancy, review the 39 public records without current-run exact-ID evidence, validate the two public WMS/Jenkins type conflicts, and refresh/reconcile the WMS and views sources when new source exports are available. Re-run release preflight and browser regression against the resulting snapshot before Object Storage promotion. The Jenkins Admin report remains a separate authenticated service; static Object Storage cannot run retests or persist shared review lists.

## Objectives

Document how saved Jenkins report evidence is integrated into the Analytics Admin and the remaining deployment work.

## Estimated Time

Estimated Time: About 10 minutes to review the integration and boundaries.

## Acknowledgements

The integration was verified locally with an isolated test database; live Jenkins data refresh and production deployment remain separate.
