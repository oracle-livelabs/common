# Manual Review Findings and Review Process

## Confirmed design

- The local Jenkins merge is the 19 Nov 2026 report: 849 of 889 eligible records, with P1 at 90 items / 148 occurrences, P2 at 419 / 2,325, and P3 at 0 / 0.
- Keep Jenkins evidence read-only. Manual findings remain a separate source and are created or assigned by Admin; authors see the saved finding on item details.
- Add a protected Admin **Review process** page with tabs for finding type definitions and assigned findings.
- Seed two editable finding types: security information visible in an image (P1) and outdated UI screenshot (P3). Admin can add other types with a fixed P1/P2/P3 priority and author-facing definition.
- Each assigned finding keeps an item, type, location, status, and author-facing explanation. Its priority comes from the selected type. Preserve revision history and existing per-item cleanup data.
- Open manual findings continue through the existing review score and Disable now queue. P1 findings qualify items for Disable now; P2/P3 findings affect score. Resolved or verification-required findings do not add open-finding points.
- Add the finding type to the author-facing detail card. Keep Jenkins summaries and occurrences unchanged.

## Implementation steps

1. Add isolated Admin UI coverage for the Review process route, built-in types, assignment, author detail display, and P1 queue inclusion; run it once to confirm it fails first.
2. Add durable finding type definitions and server validation, while preserving the existing Admin cleanup review API and revision history.
3. Build the Review process tabs for type management, per-item assignment, and the assigned-findings table; add the page to the protected Admin navigation and service package.
4. Update the existing Admin item editor to use the same type catalogue, and display finding type and priority in item details.
5. Run the targeted Admin and dashboard browser checks, inspect the local pages, and confirm the live preview remains available at `http://127.0.0.1:4175`.

## Scope boundaries

- Do not modify the applied Jenkins report or its P1/P2/P3 occurrence totals.
- Do not change score weights or make P2/P3 findings urgent by themselves.
- Do not add author write access; the selected access model is Admin-only editing with author-facing display.
