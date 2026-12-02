# Tenancy administration deployment

Admin login requires the Python service to run. Uploading files to Object Storage
alone cannot execute the service, verify a secret password, or protect admin API
data. Do not upload `.private`, the credential text file, or the SQLite database
to a bucket, static site, GitHub, or a container image.

## Shared GitHub dev environment

Use the selected GitHub dev branch as the source for one running, authenticated
dev service. Deploy that branch to the approved internal application host behind
HTTPS. GitHub Pages can show static previews. The team uses the shared service
URL and the same configured Admin credentials to sign in and save work. The
service persists cleanup findings and history in one private SQLite store.
Status definitions and item assignments are written to the checked-out project's
tracked `dev/config/dashboard-status-state.json` file. Run the shared dev service
from a writable Git checkout; review and include that diff in a pull request. The
UI does not commit or push.
Each save is visible to teammates on refresh. Keep one running instance for this
SQLite deployment and preserve its private data mount across code deployments.

All team members use the same shared Admin credentials and have the same Admin
permissions. Status assignments identify the cleanup state of each item; this
shared login does not identify the individual person who saved a change.

Object Storage serves a separate immutable website release. Build one reviewed
cleanup snapshot on Monday in Europe/Bucharest using the [Monday release
commands](../../deploy/README.md). Production reads that bundled projection.
Dashboard status saves update a tracked config file; private review changes stay in
the shared service database. Production activation is a separate gateway
operation. Set up the actual
dev host, private persistent storage and production gateway before scheduling it.

## Service deployment on the approved dev host

Build `dev/scripts/build-admin-service.py --output <new-archive.zip>`. Upload this
credential-free archive to the approved application host and extract it as the
service project directory. Python 3.10 or newer is required. The HTTP service uses
Python's standard library; publishing Admin visibility changes also requires
Node.js 18 or newer for the public projection builder. Keep the reviewed
`dev/config/dashboard-policy.json` with the service and source build inputs.

The Admin service does not accept spreadsheet or Jenkins-report imports. Offline
source refresh scripts that read WMS `.xlsx` workbooks require `openpyxl` in the
local data-build environment.

Configure credentials interactively on the host:

```sh
python dev/scripts/admin-server.py --configure
```

Alternatively, with the local service stopped, transfer its
`.private/admin/admin.sqlite3` through a private administrative channel to the
same project-relative location on the host. This preserves accounts,
captured snapshots and review history. Never distribute the initial password
file as part of the deployable archive. Restrict the runtime directory to the
service account and maintain an encrypted backup. Set
`LIVELABS_ADMIN_STATE_DIR` to the absolute path of the private data mount when
the runtime state is stored outside the project tree.

Start the service behind an HTTPS reverse proxy or approved gateway:

```sh
python dev/scripts/admin-server.py --host 127.0.0.1 --port 4175 --public-origin https://YOUR-APP-HOST
```

Replace the placeholder with the exact origin users open, with no trailing slash
or path. The gateway must preserve that Host header. It must route
`/admin`, `/admin/*` (including saved Jenkins report files), `/api/admin/*`, `/api/dashboard-admin-state`, `/api/dashboard-contacts`,
`/admin-assets/*`, `/assets/admin-login.js`, and `/assets/admin-login.css`
to the service. Shared `/assets/*` and dashboard
paths can be served by the service as well, or by the existing static origin
under the same application domain. Hosting the entire service under a URL path
prefix requires additional URL configuration; the current routes assume origin
root.

Public-origin mode marks session cookies Secure and checks mutations against
the configured HTTPS origin. Keep the service port private; only the gateway
should reach it. Use the platform's process supervisor and a persistent disk
mounted at `<project>/.private/admin` when deploying as a container. Configure
the platform's internal access controls for the intended audience.

The Jenkins reports page reads saved QA report runs from a local archive. Mount
or copy the QA automation report archive on the service host and set
`LIVELABS_ADMIN_QA_REPORTS_DIR` to its `reports` directory. The service displays
saved reports and retest lists only. It does not import reports, change the
dashboard overlay, or connect to a Jenkins server.

## Additional WMS contacts

The supplemental WMS contact index is private runtime state, separate from the
public inventory and the service ZIP. Generate it from the reviewed WMS exports
with `dev/scripts/build-views-wms-contact-index.py`, using the active public
inventory as `--inventory` and `.private/admin/views-contacts.json` as `--output`.
The `.json` extension produces the service payload; a `.js` extension is retained
only for older private candidate workflows. All output must stay under `.private`.

Only unambiguous LiveLabs ID matches are used. Support, Technical, Manager and
Other contact roles are checked in that order; the owner email is not repeated
as an additional contact. Missing contacts remain missing.

Back up and provision this file through the same private channel as Admin state.
The `/api/dashboard-contacts` response is not cached. It permits a local preview
only when both the bound listener and client are loopback addresses and no public
origin is configured. Remote use requires an Admin session. The static Object
Storage bundle cannot supply this private API; private supplemental contacts
must not be copied into its assets to compensate. If ordinary authenticated
dashboard users need these contacts, configure an approved service authentication
policy before tenancy rollout.

## Dashboard, search and inventory routes

The canonical source is `dashboard/index.html`. The dashboard uses
`/dashboard/?view=retirement`, `?view=at-risk`, and `?view=performance`.
Old `?view=urgent` links open the consolidated retirement and urgent-fix table.
The service redirects legacy root/dashboard entries to
`/dashboard/`. Search and record details use `/search/?q=...` and
`/search/?livelabs_id=...&wms_id=...`. LiveLabs ID identifies an individual
record; WMS ID groups related records and can be ambiguous by itself.

Full inventory browsing is protected at `/admin/inventory`; the service
redirects legacy `/inventory` routes there. `/api/admin/inventory` requires an
admin session. Do not map the full inventory JSON into a static origin.

For Object Storage behind a gateway, map `/dashboard/` to
`dashboard/index.html`, `/views/` to `views/index.html`, and `/search/` to `search/index.html`. Preserve queries
and apply equivalent mappings under any application prefix. Object Storage
alone requires exact object keys; clean directory routes need gateway rules.
Serve `/assets/*` and the public inventory JSON as files, never as an HTML
fallback. The static site loads `assets/data/dashboard-state.json` from its own
release. Team members use the separate dev origin for protected Admin work.

Explicitly run `python dev/scripts/build-page-entrypoints.py` after reviewing a
canonical page edit. It synchronizes root, search and legacy inventory shells
from the dashboard. Both release builders validate page parity without writing
source. The static builder also checks the generated public projection; run the
explicit data synchronization workflow after a source refresh, then validate
before packaging. A web release omits the duplicate `file://` inventory payload
by default; `--include-file-fallback` is an optional offline packaging mode.

Upload a complete immutable release, including its loader, CSS and public JSON.
The current frontend eagerly requests the large public inventory during startup;
tab fragments are lazy but include their full generated table contents. Payload
splitting and paginated queries remain planned performance work.

A complete static package includes a reviewed, inventory-bound public-cohort QA
projection. Use `python deploy/build-upload.py` for the compact handoff and its
exact-artifact browser checks. Supplemental contacts remain private service
state; they are not copied into website assets. Local checks do not establish
the deployed authentication or gateway configuration.

## Static administration limitations

Continue uploading the existing static dashboard bundle. Administration requires
an additional backend and same-origin gateway routing before its protected pages
can be available. A frontend-only login would expose its password or verifier to
every browser and cannot enforce access to admin data.

This package is prepared locally. No tenancy host, gateway, DNS or deployment has
been configured by this task.

## Objectives

Describe the intended tenancy deployment boundary and the Analytics Admin routes it would expose.

## Estimated Time

Estimated Time: About 10 minutes to review the deployment notes.

## Acknowledgements

The package was prepared locally. This document records intended configuration and explicitly leaves tenancy deployment unverified.
