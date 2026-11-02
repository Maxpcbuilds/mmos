# MAXIMUMOS — Product Phase 1: UI/UX Development

## What it is
Phase 1 builds the full front-end experience of MAXIMUMOS ("Your Business. Your AI Workforce."). It covers the landing page, sign-in screens and all eight dashboard sections. Every screen runs on clearly labelled Indian demo data in ₹, with no real backend features, payments or AI. It also delivers the finalised Blueprint Revision 3.1 document, with the founder's four clarifications.

## Who it's for
- **The founder:** to review the look, feel and flow of the product before Phase 2 (authentication and database).
- **Prospective users and investors:** viewing the preview link. The demo business is **"Nimbus Pixel Studio"**, a fictional digital agency in Bengaluru.

## Core features and experience

**Honesty rules on every screen**
- A persistent **"Demo mode · Sample data"** badge appears on the screens. Any feature that isn't live yet carries a **"Planned · Phase N"** tag.
- No screen implies that saving, emailing, payments or AI actually work.
- No API keys and no payment gateway are connected.

**Landing page**
- Hero with tagline, "Your AI Workforce" agent section (the 5 agents), feature highlights, a pricing section (Free ₹0, Starter ₹299, Professional ₹599, Business ₹1,199 per month), FAQ and footer.
- The pricing buttons lead to sign-up. Payments are marked "Coming in Phase 7".

**Login and registration**
- Polished forms with field validation: email, password strength, business name, business type, and a GSTIN format check.
- Submitting opens the demo dashboard with a notice: *"Demo mode — no account was created. Real sign-in arrives in Phase 2."*

**App shell**
- Collapsible sidebar on desktop, compact rail on tablet and a bottom/drawer menu on mobile.
- Top bar with the business name, a search field (demo only) and a notifications icon.
- Navigation: Overview, AI Assistant, Customers, Finance, Sales Analytics, Automations, Reports, Settings.

**Overview**
- Key figures for revenue this month, outstanding amount, expenses and profit.
- Revenue trend chart, recent invoices, follow-ups due today and an "AI recommendations" card (labelled as sample insights).

**AI Assistant**
- Chat layout with the agent picker (Business Manager, Finance, Customer, Sales, Automation) and a **labelled sample conversation**.
- The message box is disabled, with *"AI connects in Phase 5"*. The usage meter shows a sample plan limit.

**Customers**
- Searchable, filterable customer and lead table, with segments such as Retainer, Project, Lead and Inactive.
- Customer detail panel showing contact details, history and follow-ups.
- "Add customer" form that validates input, then explains saving arrives in Phase 3.

**Finance**
- Summary cards and invoice list with statuses (Paid, Partially paid, Overdue, Draft).
- GST-style invoice preview: GSTIN, HSN/SAC code, CGST/SGST or IGST split, round-off line.
- Expense list by category, outstanding payments ageing chart and a simple P&L summary.
- "Create invoice" is a demo form whose totals are previewed only. Real calculation runs on the server from Phase 4.

**Sales Analytics**
- Revenue by month, comparison with the previous period, revenue by service, and top clients.
- A forecast chart labelled **"Illustrative sample forecast — Planned Phase 6"**.

**Automations**
- Cards for payment reminders, follow-ups, scheduled reports and welcome emails, each with on/off toggles (demo only, nothing is sent).
- Activity log of sample runs.

**Reports**
- Report library: P&L, GST summary, outstanding payments, sales and customer reports, each with a period picker.
- Export buttons marked "Planned · Phase 4/6".

**Settings**
- Tabs for Business profile (GSTIN, state, financial year starting 1 April), Team and roles, Plan and billing (shows Free plan; upgrade marked Phase 7), Notifications, Security (sessions and 2FA marked Phase 2) and Data and privacy.

**Indian formats and design**
- Numbers in ₹ use Indian grouping (₹1,23,456.00). Dates use DD/MM/YYYY and the financial year label FY 2025-26.
- Dark luxury design: deep navy background, electric-blue and violet accents, subtle glass cards, premium typography and calm motion. Charts are clean and lightly styled.
- One consistent design system is reused across every screen.

**Ready for later phases**
- All demo data sits behind one data layer whose shapes match the Revision 3 model: organisation ID on each record, amounts in paise with a currency code, invoice numbers per GSTIN and financial year.
- Phases 2–6 can then swap in the real APIs screen by screen without redesigning anything.

**Blueprint Revision 3.1**
- The final blueprint document is saved in the project and viewable on a read-only **/blueprint** page. Revision 3.1 makes four clarifications:
  1. **India's data protection law:** the Act (2023) and the Rules (notified 13 Nov 2025) are listed separately. Their phased start dates are shown as immediate, 12 months and 18 months (about May 2027).
  2. **8-year financial retention:** described as a conservative platform policy. The legal requirements for each type of record (GST, Companies Act, Income-tax) still apply.
  3. **GST e-invoicing:** the invoice design stays extensible, so the government e-invoice portal format, registration numbers and QR codes can be added later without a rebuild.
  4. **Operating costs:** each figure is labelled Estimated or Confirmed, and every assumption is listed.

## Phase 1: what gets built now
- **Front end:** all ten screens above (landing, login and sign-up, plus the eight dashboard sections) with Bengaluru agency demo data, working navigation, responsive layouts and form validation.
- **Blueprint:** the Revision 3.1 document and its /blueprint viewer page.
- **Testing:** every page and navigation link checked on desktop, tablet and mobile, plus forms and interactions, with zero browser console errors.
- **Completion report:** screenshots and the preview link.
- **Stop point:** work stops after Phase 1. Phase 2 (real authentication, database and business data separation) starts only after the founder's explicit approval.
