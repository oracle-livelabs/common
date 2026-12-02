# Data freshness review — 2026-11-19

## Current integrated snapshots

- **WMS:** active canonical inventory has 2,334 records from the 12 November 2026 source set. The public projection has 889 records: 610 workshops and 279 sprints. The 12 November `Primary_report_All_Workshops_&_Sprints.xlsx` and `Kitchen_sink_All_Workshops_&_Sprints.xlsx` match the selected source manifest hashes.
- **Views:** the 11 November workbook is integrated by exact LiveLabs ID across all six sections: Last Week 1,163 rows; Last Two Weeks 1,053; Last Month 1,163; Last 90 Days 1,266; Last 180 Days 1,321; Last Year 1,461. Period boundaries and the Last Week interpretation are still unconfirmed, so those values are not cleared for retirement policy.
- **Jenkins:** the 17 November run is active in Admin and staged in a static public projection for 849/889 public records (95.5%). The stored 902-record full-inventory overlay exactly matches the regenerated exact-ID merge. It is failed evidence: 3,131 passed and 614 failed checks out of 3,745; no new checks ran. Four grouped multi-ID items were excluded and no same-run detailed findings export was supplied. See [the Jenkins reassessment](jenkins-report-reassessment-2026-11-19.md).
- **GitHub:** collection completed on 12 November, but the crawl used the 28 September inventory to resolve item paths. It includes 1,246 complete path histories, with 2 repositories unavailable. The 1,245 exact-ID overlaps with current records are not promoted as update-date evidence because current mapping/title context is not fully reconciled; the dashboard correctly leaves current GitHub update evidence unclassified.
- **Governance:** tags and classifications still date to 28 September. Current WMS type is unknown for 50 records and publish type for 572 records. No new authoritative tag/classification source was supplied.

## WMS publication-source discrepancy

The current Primary report has 1,754 LiveLabs IDs with `Publish Status=Published`; the `All Workshops Report.xlsx` route has 1,738 rows. Their overlap is 1,732 IDs: 22 are Primary-only and 6 are route-only. The project currently uses the Primary report as its all-status source and derives the public cohort with its existing publication policy. This source disagreement is preserved as an explicit promotion gate rather than silently choosing one list.

## Source hashes

| Input | Bytes | SHA-256 |
| --- | ---: | --- |
| Primary WMS | 284,848 | `e599768f04e88f102386937591a466c21857e93ea0afa8797f893dd04ed183a9` |
| Kitchen Sink WMS | 731,029 | `4f4061cfa830339d743bceb93c9c6d2332dd5eb62a8dd700259059550526a81a` |
| Published WMS route | 122,412 | `9a89e31072b761e9bcfd14f10998194c796b4760f42849ffa55de714237ba496` |
| Views workbook | 545,256 | `1bbf2608f1de3bcb689deef4734e113860e6195daf9ff353b1830f2714f5e58b` |
| GitHub collection manifest | 5,148 | `25e08daf6df36fc6e3be05be51e6d7d86260ee4ce518eaddb0fef68ad3f3a5f8` |
| Jenkins JSON | 74,422,887 | `2f7d110e984acf1822e157c65bd3fc5b4f3d72687f559932e98db2501a479162` |
| Active canonical inventory | 46,442,685 | `a67fa9b2d0927a6faf668beaeab962d53a756dad966162bc62a4f747819aaedb` |
| Public projection | 17,124,660 | `c880e5f1df80367a9e13593824623b82fefcf7983e1a4e6fb55edc0299253187` |

## Release result

The current local compact release candidate is `2026-11-19-reviewed-candidate-r4` (release ID `2026.11.19-a40ddd77f80d754c`), with 28 files (30,788,541 bytes), only the 889-record public projection, and the 849-item exact-ID Jenkins static projection. It records the active Admin merge ID `65605203861c7ae5b654ea2d64ee38c6`. The authenticated Admin database and full 2,334-record inventory are excluded. Strict browser acceptance passed 104 checks for this candidate, including root, nested, and release-prefix hosting, mobile overflow, direct details, Views, score validity, and missing-QA behavior. The strict Object Storage preflight passed 17 checks and failed on three intentionally unresolved gates: governance snapshot, retirement/view-period verification, and WMS publication-source reconciliation.

**Tenancy status: not ready.** This candidate must be served only behind the approved internal authentication gateway. Do not promote it until those three source/governance gates are resolved and the release is rebuilt and rechecked.
