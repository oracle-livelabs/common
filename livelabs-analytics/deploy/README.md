# Build and review an upload

From the project root, with the reviewed Admin service running, build a preview:

```powershell
python deploy/build-upload.py --service-url http://127.0.0.1:4176
```

The builder checks the source-derived files, exports the current public-cohort QA projection, builds both artifacts, scans their boundaries, exercises the packaged website without an API, and runs strict preflight. It preserves an existing output; choose a new `--output dev/releases/<name>` for another build. A preview omits draft cleanup changes and cannot authorize a production promotion.

The default source review compares the current November candidate. For a later reviewed input set, supply its private candidate directory using `--candidate <directory>`. Freshness checks require unchanged inputs, an active matching inventory, resolved classifications/tags/periods, fresh QA and no unresolved candidate review gates; they do not become true merely because the build date changes.

```text
upload/
  website/                 # Only these contents are Object Storage objects
    index.html
    release-manifest.json
    dashboard/index.html
    search/index.html
    views/index.html
    assets/                # Shared CSS, JS, images, fonts, fragments and data
      data/portfolio.json
      data/score-baselines.json
      data/dashboard-state.json
  service/admin-service.zip
  verification/            # Source review, preflight, browser evidence, hashes
  READINESS.json
  UPLOAD.md
```

The website has at most three file-path levels. Semantic page routes are retained so bookmarked detail links continue to work. Developer dependencies, archives, full inventory, private contacts, source exports, credentials and databases are excluded from the website.

`READINESS.json` is the controlling result. Exit code 0 means all build gates pass for the recorded Monday. Exit code 2 leaves a technically checked candidate with explicit promotion blockers. A source update must be reconciled and reviewed before changing source-freshness/governance declarations. New timestamps alone do not establish fresh data.

## Monday production handoff

Run the commands on the shared dev service host or on a release runner with access to its local listener and an identical reviewed inventory. The main Admin reviews the captured author-facing notes, findings, tags, and retirement status and approves the displayed SHA-256 for that exact file.

```powershell
python dev/scripts/cleanup_release.py capture --service-url http://127.0.0.1:4175 --output .private/releases/cleanup-MONDAY.json
```

On Monday in Europe/Bucharest, build and verify a new immutable package. Replace `APPROVED_SHA256` with the hash of the reviewed snapshot. Use a unique output path for the week.

```powershell
python deploy/build-upload.py --service-url http://127.0.0.1:4175 --candidate REVIEWED_SOURCE_CANDIDATE --cleanup-snapshot .private/releases/cleanup-MONDAY.json --approved-cleanup-sha256 APPROVED_SHA256 --output dev/releases/MONDAY
python deploy/build-upload.py --verify-promotion dev/releases/MONDAY
```

Capture works any day. The build and the final verification require the approved calendar Monday. Review the exact package and activate one verified release through the approved gateway on that Monday. The package consumes the explicitly approved snapshot independently of any changes made on dev after capture. Static pages use their bundled projection, so even a same-origin service route cannot substitute live dev cleanup. The package includes author-facing content for exact public IDs only. User accounts, reviewer assignments, credentials, and audit events stay in private dev storage.

Upload only `website/` contents into the release manifest's immutable Object Storage prefix, with the content types in `verification/upload-objects.json`. Put an approved authenticated gateway in front of this internal contact-bearing site. Map `/`, `/dashboard/`, `/search/` and `/views/` to their index objects; preserve queries, directory routes and the selected release prefix. Keep the prior prefix for rollback.

The Admin service archive is for a private application host, not the website bucket prefix. It preserves the supported runtime paths instead of rewriting backend imports. Configure credentials on the host. Provision `.private/admin` and supplemental contacts through a private administrative channel; they are deliberately absent from the archive. Static hosting alone cannot provide protected Admin APIs or private additional contacts. The gateway must route Admin/API requests to the service and enforce the intended authentication policy.

See [tenancy setup and private contact routing](../dev/admin/TENANCY-DEPLOYMENT.md). Local/package checks do not verify a deployed gateway or tenant configuration. No build command uploads files or changes a tenancy route.
