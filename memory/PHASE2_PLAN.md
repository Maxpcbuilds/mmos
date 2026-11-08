# Phase 2 continuation

Preserve existing UI and existing customer functionality. No Phase 3 expansion.

Files: security/http_security/tenancy/db/audit libs; auth/org/customers routers; auth/customer/membership models; membership router; frontend auth/api/session/organizations helpers; existing Settings/AppShell/Auth/Recovery/Overview and new OrganizationControls/TeamPanel/JoinOrganization; App routes; blueprint delivery addendum; memory SPEC/test credentials/final report; ops replica instructions/init; existing tests corrected to actual PUT contract plus new multi-tenancy regression tests.

Known gaps on inspection: single organization per user; owner-only roles; JWT logout not revoked; registration and reset not transactional; no CSRF token; unversioned API; broad index exception swallowing; client-controlled plan; stale email link config; old unfinished tests assert partial PUT and hide org_id contrary to actual contract. Existing dashboard demo modules will remain clearly labelled SAMPLE/MOCKED.

Join policy: email-bound invitation, single use and expiring. Existing user follows link and signs in; new user registers a business then accepts. Owner can assign Admin/Staff/Accountant; Admin can manage Staff/Accountant only. Owner membership cannot be demoted or removed. Currency INR. Subscription records initialized Free with no charges/paid entitlements.