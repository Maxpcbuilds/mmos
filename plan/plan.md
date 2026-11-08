# MAXIMUMOS: Finishing Phase 2 (Accounts, Businesses and Data Separation)

MAXIMUMOS is an AI-powered business management platform for Indian small businesses. Its tagline is "Your Business. Your AI Workforce."
**The project is in Phase 2.** The Phase 2 work is built, and only the final checks are left before it can be called done.

## Who it's for
- Owners of small retail shops, coaching centres, freelancers, agencies and service companies who run their business from one dashboard.
- Their team members (Admin, Staff, Accountant), who each get their own level of access.

## Where the project stands
| Phase | Status |
|---|---|
| Phase 0: Blueprint | Done and approved |
| Phase 1: Landing page, design system, dashboard look | Done. The dark navy look with blue and violet accents is kept as it is |
| **Phase 2: Sign-in, database, data separation between businesses** | **Built. Final checks in progress** |
| Phases 3 to 10 | Not started. Dashboard numbers for those modules are still sample data |

## Core features and experience (Phase 2)
- **Real accounts:** sign up, sign in and sign out, with passwords stored securely.
- **Email verification and password reset:** emails go out through the managed email service.
- **Sessions:** a signed-in session stays secure, and signing out or resetting the password ends it.
- **Businesses (organizations):** each business has its own private space. One person can belong to several businesses and switch between them.
- **Roles:** Owner, Admin, Staff and Accountant, each with its own permissions.
- **Strict data separation:** the server works out which business a request belongs to. One business can never see or change another business's records.
- **Reliable saving:** actions that touch several records at once, such as creating a business together with its owner membership, either save completely or not at all.

## User flow
1. A visitor signs up, verifies their email and creates their business.
2. The owner lands on the dashboard (the existing Phase 1 design) and adds customers.
3. The owner invites team members and gives each one a role.
4. A team member signs in and sees only what their role allows, and only for that business.
5. Anyone who forgets their password resets it by email. Their old sessions are signed out.

## UI/UX feel
- No changes to the design. The Phase 1 look (deep navy, blue and violet accents, light glass effect, premium type) stays exactly as it is.
- Sign-in, sign-up, reset and business-switching screens use the same design system.

## Implementation phases
**Phase 1 (now): close out Phase 2**
- Re-run the end-to-end browser check on the customer flow: create, view, then delete. The last fix addressed a timing glitch on the Customers page.
- Run a full independent verification of Phase 2:
  - Sign-up, sign-in and sign-out
  - Email verification and password reset
  - Sessions ending at the right times
  - Each role's permissions
  - Data separation, tested by having one business try to reach another business's records
  - Switching between businesses
- Fix anything the checks find, then mark Phase 2 complete.

**Phase 2 (next): Phase 3, Customers and CRM**
- A full customer database with contact history.
- Leads, follow-up tracking and customer groups.

**Phase 3 (after): Phase 4, Finance**
- Invoices and expenses.
- Payment tracking and money still owed.
- Profit-and-loss summaries.

## Assumptions
- The goal right now is to finish and verify Phase 2, not to start new features.
- Phase 2 is not called complete until the full independent verification passes.
- The Phase 1 design stays untouched.
- Email uses the managed email service, so you don't need to provide an email key.
- Data for the other modules (finance, analytics, AI) stays as sample data until each of those phases is built.
