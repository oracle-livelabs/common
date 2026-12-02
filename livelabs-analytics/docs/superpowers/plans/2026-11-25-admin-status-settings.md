# Admin status settings redesign
Date: 2026-11-25

## Scope
Replace the Tags and Review Admin routes with one Status settings page. Add stable generated status codes, definitions, priority colors, per-LiveLabs-ID assignments, and a public-safe projection used by dashboard tables and item details. Keep the four requested Admin pages. Expand and align the filters on Missing contact and Portfolio inventory; omit Unknown content type on Missing contact.

## Implementation sequence
1. Replace tag-state persistence/API with status definitions and assignments, validated against the public Workshop/Sprint inventory.
2. Build Status settings tabs for definitions and assignments, with item detail links.
3. Project assigned status into the Disable now table and item details.
4. Remove Tags and Review navigation/pages/endpoints.
5. Expand and group all Missing contact and Portfolio inventory filters; remove the Unknown option.
6. Inspect source diffs, check the local HTTP service, and review the rendered Admin pages.

## Data rules
- Codes are generated from the initial status name and remain stable when labels are edited.
- Priority determines the display color: critical/red, high/amber, standard/blue, low/green.
- Assignments use exact LiveLabs IDs and only public Workshop/Sprint records.
- Dashboard projection contains only public status definitions and assignments.
