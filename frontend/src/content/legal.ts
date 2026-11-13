// Public legal pages. Plain English, matched to how MAXIMUMOS actually works (backend/lib/plans.py,
// lib/billing.py, lib/backups.py, lib/data_export.py). {{placeholders}} are filled from /platform/legal
// (company details set in the server environment). Not legal advice: have a lawyer review before launch.
// Bump backend/lib/legal.py LEGAL_VERSION and EFFECTIVE_DATE whenever Terms or Privacy wording changes.

export type Block = string | string[]; // a paragraph, or a bulleted list
export interface Section { heading: string; blocks: Block[] }
export interface LegalDoc { slug: "privacy" | "terms" | "refunds" | "contact"; title: string; intro: string; sections: Section[] }

const privacy: LegalDoc = {
  slug: "privacy",
  title: "Privacy Policy",
  intro: "This policy explains what personal data {{brand}} collects, why, who it is shared with, how long it is kept and the rights you have under India's Digital Personal Data Protection Act, 2023 (DPDP Act). {{brand}} is operated by {{legal_name}} (“we”, “us”).",
  sections: [
    { heading: "Two kinds of data, two roles", blocks: [
      "Your account data — your name, email, password and how you use the app. For this data we decide why and how it is used, so we are its Data Fiduciary.",
      "Your business records — the customers, invoices, payments, expenses and notes you enter about other people. Your business decides why that data is kept, so your business is its Data Fiduciary and we process it only to run the service for you, as your Data Processor. Your business is responsible for having a lawful reason to store its customers' details and to send them reminders.",
    ] },
    { heading: "What we collect", blocks: [[
      "Account: your name, email address, a one-way scrambled form of your password (never the password itself), the businesses you belong to and your role in each.",
      "Business profile: business name, type, and if you add them, legal name, GSTIN, PAN, state and address.",
      "Business records you enter: customers and leads (names, contact person, phone, email, GSTIN, address, notes and follow-ups), invoices, payments received, payment claims from your customers, expenses, reminders and your UPI or bank details for the “Get paid” page.",
      "AI assistant: the questions you ask and the answers. To answer, the assistant is sent a summary of your business figures and your customers' business names — never their phone numbers, email addresses, GSTINs, addresses or notes. AI-drafted payment reminders also use the contact person's first name and the invoice details.",
      "Support: messages you send to our support team.",
      "Payments to us: handled by Razorpay. We receive the plan, amount, status and Razorpay reference numbers — never your card number, UPI PIN or bank password.",
      "Security and service logs: sign-in times, the internet (IP) address used, failed sign-in attempts, and technical error records (which never contain your business records).",
    ]] },
    { heading: "Why we use it", blocks: [[
      "To provide the service you signed up for: storing your records, creating invoices and reports, sending the emails you switch on (such as payment reminders to your customers) and answering your AI questions.",
      "To bill you for paid plans and keep tax records of those bills.",
      "To keep accounts secure: preventing fraud, stopping password guessing and investigating problems.",
      "To send you service messages: email verification, password resets, billing receipts, important changes and replies from support. You can switch off optional summaries in Settings → Notifications.",
      "We do not sell personal data, show advertising or use your business records to train AI models.",
    ]] },
    { heading: "Consent", blocks: [
      "When you create an account you agree to this policy and our Terms of Service; we record which version you agreed to and when. You can withdraw consent at any time by closing your account (see “Your rights”). Withdrawing does not affect what was done before, and some records must be kept by law even after you leave.",
    ] },
    { heading: "Who we share it with", blocks: [
      "Only these service providers, only for running MAXIMUMOS, under their own security commitments:",
      [
        "Emergent — hosts the application and its database, and sends our emails (through its email provider, Resend).",
        "Razorpay — takes subscription payments and, if you switch on online payments, your customers' payments to you.",
        "Google (Gemini API) — answers AI assistant questions and drafts reminders. {{ai_note}}",
        "A cloud storage provider — keeps our encrypted daily backups.",
      ],
      "We may also disclose data when Indian law requires it, for example to a court or regulator, and only as much as required. Some providers may process data outside India; we only use providers in countries that the Government of India has not restricted.",
    ] },
    { heading: "How long we keep it", blocks: [[
      "Account and business records: while your account is open.",
      "Invoices, payments, expenses and our bills to you: 8 years after the end of the financial year they belong to, because tax and accounting laws require these records to be kept. Your business may have its own obligations; please check with your Chartered Accountant.",
      "Failed sign-in records: 1 day. Technical error records: 14 days. Payment webhook records from Razorpay: 180 days. Email and in-app notification history: while your account is open.",
      "Backups: encrypted copies are kept for up to 14 days (daily) and 12 months (one per month). Data deleted from the app disappears from backups as they expire.",
      "When you ask us to close your account, personal data that no law requires us to keep is deleted or anonymised within 30 days of your request.",
    ]] },
    { heading: "Your rights", blocks: [
      "Under the DPDP Act you can:",
      [
        "Access your data — download it any time from Settings → Privacy & data (“Download my data”; owners can also download all business data).",
        "Correct or update it — edit your profile and business details in Settings, or ask us.",
        "Erase it — ask us to delete your account and data; we will do so except for records the law requires us to keep, and tell you what was kept and why.",
        "Withdraw consent — by closing your account.",
        "Nominate someone to exercise these rights for you if you die or cannot act.",
        "Raise a grievance with our Grievance Officer, and if you are not satisfied with the answer, complain to the Data Protection Board of India.",
      ],
      "To make a request, open Help & support in the app and choose “Privacy & my data”, or email {{grievance_email}}. We will confirm within 7 days and complete the request within 30 days, or tell you why it will take longer.",
      "If your data is in a business's records (for example, you are a customer of a business that uses MAXIMUMOS), please contact that business first: it decides how your data is used. We will help it respond.",
    ] },
    { heading: "Security", blocks: [[
      "All traffic is encrypted (HTTPS). Passwords are stored only as salted bcrypt hashes.",
      "Every business's data is kept separate; automated tests check that one business can never reach another's records.",
      "Our staff can open a business's details only with a written reason; the business sees that access in its Security activity, and every staff action is logged.",
      "Staff sign-in needs a password and an authenticator code. Backups are encrypted.",
      "If a personal data breach happens, we will inform the Data Protection Board of India and the people affected as the law requires, with what happened and what to do.",
    ]] },
    { heading: "Cookies", blocks: [
      "We use only the cookies needed to keep you signed in and to protect forms against forgery. We use no advertising or tracking cookies, so there is nothing to opt out of.",
    ] },
    { heading: "Children", blocks: [
      "MAXIMUMOS is for businesses. You must be 18 or older to create an account. We do not knowingly collect data about children; if you think we have, contact us and we will delete it.",
    ] },
    { heading: "Changes and contact", blocks: [
      "If we change this policy in a way that matters, we will tell you by email or in the app before the change takes effect. Grievance Officer: {{grievance_officer}}, {{grievance_email}}. Postal address: {{legal_name}}, {{address}}.",
    ] },
  ],
};

const terms: LegalDoc = {
  slug: "terms",
  title: "Terms of Service",
  intro: "These terms are the agreement between your business and {{legal_name}} (“we”, “us”) for using {{brand}}. By creating an account you accept them on behalf of your business. Please read them with our Privacy Policy and Refund & Cancellation Policy.",
  sections: [
    { heading: "The service", blocks: [
      "{{brand}} is online software for running a small business: customers, invoices, payments, expenses, reports, reminders, automations and an AI assistant. It is a tool to help you; it does not replace your accountant, lawyer or your own judgement.",
    ] },
    { heading: "Your account", blocks: [[
      "You must be 18 or older and allowed to act for the business you register.",
      "Give correct details and keep your password private. You are responsible for what happens under your account and for the people you invite to your team and the roles you give them.",
      "Tell us at once if you think someone else has used your account.",
    ]] },
    { heading: "Plans, trial and billing", blocks: [[
      "Plans, prices and limits are shown on our pricing page. Prices are per month; GST and other taxes apply as shown at checkout.",
      "The 14-day free trial of the Starter plan needs no card. If you do not set up a payment before it ends, your business moves to the Free plan; nothing is deleted.",
      "Paid plans renew every month through the autopay (UPI AutoPay or card mandate) you approve with Razorpay, until you cancel.",
      "If a renewal payment fails we keep your plan for 7 days while you fix it; after that your business moves to the Free plan.",
      "Going over a plan's limits never deletes anything: adding more pauses until you upgrade or remove items.",
      "Cancellations, upgrades, downgrades and refunds work as described in the Refund & Cancellation Policy.",
    ]] },
    { heading: "Your data", blocks: [[
      "You own the records you put into {{brand}}. You give us permission to store and process them only to provide the service to you.",
      "You are responsible for having the right to store your customers' details and to contact them, and for honouring their requests, including unsubscribing from reminder emails (we add an unsubscribe link for you).",
      "You can download your data at any time. If your account is closed, you can still ask for a copy for 30 days.",
    ]] },
    { heading: "AI assistant", blocks: [
      "AI answers and drafts can be wrong. Figures come from your records, but check anything important before relying on it or sending it to anyone. The assistant does not give professional tax, legal or financial advice. AI requests have monthly limits per plan.",
    ] },
    { heading: "Getting paid by your customers", blocks: [
      "The “Get paid” page shows your own UPI and bank details; payments go straight to you and we never hold that money. “I've paid” notes from your customers are claims only — confirm them against your bank before marking an invoice paid. Online card and UPI payments, if you switch them on, are provided by Razorpay under its terms.",
    ] },
    { heading: "Acceptable use", blocks: [
      "Do not use {{brand}} to break the law, send spam or harassing messages, store content you have no right to, attack or overload the service, get around plan limits or security, access another business's data, or copy or resell the software. We may suspend an account that does any of these, and will tell you why.",
    ] },
    { heading: "Availability and changes", blocks: [
      "We work to keep {{brand}} available and your data safe (including daily encrypted backups), but we cannot promise it will never be interrupted. We may improve or change features; if a change takes away something important on your paid plan, we will tell you in advance.",
    ] },
    { heading: "Suspension and closing", blocks: [[
      "You can stop using {{brand}} and cancel your plan at any time.",
      "We may suspend or close an account for serious or repeated breach of these terms, non-payment after the grace period, or if the law requires it. Unless the law or safety prevents it, we will tell you first and give you a chance to download your data.",
    ]] },
    { heading: "Responsibility", blocks: [
      "The service is provided “as is”. To the extent the law allows, we are not liable for indirect losses (such as lost profits or lost business), and our total liability for any claim is limited to the amount you paid us in the 12 months before the claim. Nothing here limits liability that cannot be limited by law.",
    ] },
    { heading: "Law and disputes", blocks: [
      "These terms are governed by the laws of India. Please contact us first so we can try to resolve any problem; if we cannot, the courts at the place of our registered office have jurisdiction.",
    ] },
    { heading: "Changes to these terms", blocks: [
      "If we change these terms in a way that matters, we will tell you at least 15 days before by email or in the app. Continuing to use {{brand}} after that means you accept the new terms. Contact: {{contact_email}}, {{legal_name}}, {{address}}.",
    ] },
  ],
};

const refunds: LegalDoc = {
  slug: "refunds",
  title: "Refund & Cancellation Policy",
  intro: "How trials, cancellations, plan changes and refunds work for {{brand}} subscriptions sold by {{legal_name}}.",
  sections: [
    { heading: "Free trial", blocks: ["The 14-day Starter trial is free and needs no card. You are never charged for it."] },
    { heading: "Cancelling", blocks: [[
      "Cancel any time in Settings → Plan & billing. Autopay stops at once; no further payments are taken.",
      "You keep your paid plan until the end of the month you have paid for, then move to the Free plan. Your data stays.",
      "We do not refund the remaining days of a month you cancel in, except as described below.",
    ]] },
    { heading: "Changing plans", blocks: [[
      "Upgrading starts the new plan immediately with a new monthly payment, and we automatically refund the unused days of your old plan, pro rata, to the way you paid.",
      "Downgrading takes effect at the end of the month you have paid for; there is no charge or refund for the change.",
    ]] },
    { heading: "When we refund in full", blocks: [[
      "You were charged twice for the same month, or charged after you cancelled.",
      "A technical fault on our side stopped you using a paid plan for most of the month.",
      "Tell us within 30 days of the charge through Help & support (category “Billing & plans”) or at {{contact_email}}.",
    ]] },
    { heading: "How refunds are paid", blocks: [
      "Refunds go back to the original payment method through Razorpay. We start them within 2 working days of approval; banks usually show them within 5–7 working days. You receive a credit note or refund receipt by email for every refund.",
    ] },
    { heading: "Delivery", blocks: [
      "{{brand}} is online software. Your plan is available as soon as payment succeeds; nothing is shipped.",
    ] },
    { heading: "Questions", blocks: ["Write to {{contact_email}} or use Help & support in the app."] },
  ],
};

const contact: LegalDoc = {
  slug: "contact",
  title: "Contact us",
  intro: "We are happy to help. If you already use {{brand}}, Help & support inside the app is the fastest way to reach us: your message reaches the team with your business details attached.",
  sections: [
    { heading: "Company", blocks: ["{{legal_name}}", "{{address}}", "Email: {{contact_email}}", "{{phone_line}}"] },
    { heading: "Grievance Officer", blocks: [
      "For privacy questions, requests about your personal data or complaints under the DPDP Act: {{grievance_officer}}, {{grievance_email}}. We confirm within 7 days and resolve within 30 days.",
    ] },
    { heading: "Report a security problem", blocks: [
      "If you have found a security weakness, email {{contact_email}} with “Security” in the subject. Please do not access other people's data or disrupt the service while testing; we will reply quickly and credit you if you wish.",
    ] },
  ],
};

export const LEGAL_DOCS: Record<LegalDoc["slug"], LegalDoc> = { privacy, terms, refunds, contact };
export const LEGAL_LINKS: { to: string; label: string }[] = [
  { to: "/privacy", label: "Privacy" }, { to: "/terms", label: "Terms" }, { to: "/refunds", label: "Refunds & cancellation" }, { to: "/contact", label: "Contact" },
];
