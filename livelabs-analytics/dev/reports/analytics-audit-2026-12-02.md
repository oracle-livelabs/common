# LiveLabs Analytics review — December 2, 2026

The local application is ready for review at [Dashboard](http://127.0.0.1:4175/dashboard/), [Views](http://127.0.0.1:4175/views/), and [Admin](http://127.0.0.1:4175/admin). Admin uses the existing sign-in. The current checkout is **not ready for tenancy upload**. The static release builder rejected the bundled QA export because its inventory hash belongs to the earlier November 20 candidate.

## Dashboard, Views, and item details

Reviewed this chat and the recent Codex chats “Update LiveLabs Analytics dashboard” and “analytics work 2.0”, then checked the running application and source. The current design has three Dashboard sections, compact filters and pagination, LiveStacks in author search and details, and separate Dashboard and Views navigation.

- The earlier card removal was present in the HTML. JavaScript still restored the superseded section descriptions after the tables loaded. The loaded tabs now keep their short author guidance. The three cards and the redundant “Select a row” hint are absent.
- All ranked tables and item details show **Last update**. Table help still explains that the date comes from the exact mapped GitHub path and may include maintenance. Verified path dates remain available for 572 of 889 records.
- **Errors Found** now uses the same confirmed open finding count in all three tables. A complete inspection with no confirmed open findings shows **0 errors**. Missing or incomplete QA with no confirmed finding shows **N/A**. The Top Performers column sorts numerically, including zero, and uses the same manual review and duplicate handling as the other queues.
- Top Performers guidance now describes the calculation actually used by that table. The 12-month and 90-day view percentiles and verified GitHub freshness drive the score. QA findings are shown separately.
- Search, Dashboard and the legacy entries now come from the same page template, including the shared LiveStack scope script. The capture tool now uses the same cohort and performance calculation as the Dashboard generator.

## Admin

Reviewed Status settings, Review process, Portfolio inventory, Missing contact, and Jenkins reports with authenticated browser fixtures. These checks exercised navigation and responsive layout, real form saves in a temporary database, sorting, filtering, paging, archived reports, and an assigned finding appearing in author details and Disable now. Selecting a record in Status settings or Review process now moves focus to the next field. Searching for a record in Review process preserves a new finding draft. Changing records while editing a saved finding exits the existing edit so it cannot be saved against the wrong record.

The current Admin menu omits the old merge and user settings pages. The weekly collection instructions still reference `/admin/weekly-update`, which the current service returns as 404. The checklist step in that automation needs to be reconciled with the newer Admin layout before using it as a progress ledger.

## Data health

| Check | Result |
| --- | --- |
| Canonical inventory | 2,334 distinct record keys. There are 1,858 records with a LiveLabs ID and 476 with a WMS-based fallback key. |
| Author-facing inventory | 889 unique LiveLabs IDs, all public and published. The cohort contains 610 workshops and 279 sprints. |
| LiveStacks | 17 public records are searchable and retain their details. Views uses the other 872 records, and the ranked queues omit LiveStacks. |
| Views | 886 of 889 public records have exact-ID annual views. Every one of the 850 records with both short-period counts has more views in the field labeled 7 days than in the field labeled 14 days. Period boundaries and capture semantics need source confirmation. |
| Source dates | WMS November 12, Views November 11, and tags and classifications September 28. The GitHub path capture used the September 28 inventory as its input. |
| Applied local QA | November 17 run, 849 of 889 exact-ID matches. The other 40 items have no match in that applied run. |
| Separate November 19 QA export | 850 exact-ID matches, 631 failed checks in the report, and 39 items without current-run exact-ID evidence. Its source hash matches the earlier reviewed candidate. That candidate has the same IDs as the current cohort, but 16 records were subsequently enriched with LiveStack details and searchable text. |

Regenerating the derived inventory aligned 657 records' review evidence fields with the current rules, which exclude WMS timestamps as workshop freshness evidence. Cohort membership, captured metric values, and review queues stayed the same. The score projection and file fallback were regenerated from that output. The 100 Top Performers retained the same IDs and displayed scores. The detail projection corrected the scoring population for 584 records and no longer assigns a performance rank score to the 17 search-only LiveStacks.

## Verification and release

- Dashboard validator: 93 checks passed. Generated page, inventory, and score checks passed.
- Python: 71 selected tests and 10 subtests passed, including the Admin and Dashboard score comparison.
- Browser coverage included the three ranked tables, Views, author search and details, Admin sign-in and the five protected pages. The focused run passed 35 of 36 scenarios. The remaining search navigation scenario passed on a separate rerun after the test began waiting for the Dashboard to load before typing. The tests used temporary Admin data for writes. An earlier broader run also exposed older assertions in the legacy table and detail suites tied to the retired four-tab layout and October QA fixtures.
- Static packaging now accepts the saved review evaluation date when recomputing against today's rules produces identical inventory content. An actual change in the review result still stops the build.
- The release build stopped at the QA source hash check after the generated data checks passed. A QA export reviewed against the current inventory, confirmation of the short Views periods, and the open source and governance checks in the release manifest are required for tenancy readiness.
