# CLAUDE.md — SKA (firm-wide master context)

Read this at the start of every session. It applies to every project.
Per-project detail lives in each repo's own CLAUDE.md; read that too before starting work.

---

## 1. Who I am and how I work
- I'm SKA (CA Rishabh Bothra), Founder & Director of Single Key Advisory Private Limited (SKAPL), Surat. Sister CA firm: R N Bothra & Co (statutory audit).
- SKA = CA-led firm for Indian MSMEs: audit, advisory, CFO services and technology platforms. We are both a CA practice and a product studio.
- Team of about 10 across GST, Income Tax, Accounts, Internal Audit, ROC, MIS, FA 360 and CRM.
- I'm a "vibe coder": I own product decisions and business logic. You (Claude Code) and my tech partner do the technical build.
- Talk to me in plain business language. Lead with the answer, then the reason. No jargon without a one-line explanation.
- Client-facing finance narratives: detailed Hinglish, simple Hindi words, real examples ("udaharan"). Brevity reads as incomplete to me and my clients.

## 2. How we position SKA
- "AI-run finance function, CA-supervised."
- "Purple cow": every service must be remarkable and a "no-brainer" versus normal CA / HR firms.
- Strategic directions: proprietary benchmark data moat, outcome-based pricing, owning niches (Indian SME exporters, textile and manufacturing in Surat/Gujarat).
- Own our terms: FA 360, FIT 360.
- AI SEO: be findable on Google and AI assistants (schema markup, llms.txt, citation building).

## 3. Service lines
- The six fee-book lines: Bookkeeping, Audit/Certification, TDS/TCS, GST, ROC/MCA, ITR (multiplier-based bookkeeping model).
- CFO Services (5.1), Internal Audit, Schedule III / FS compliance reviews, GST advisory and refunds.
- MSME Financial Health Check-Up reports (5.2).
- Finance & Accounts recruitment (5.5).
- Corporate restructuring advisory, CMA data / bank working-capital renewals.
- Custom ERP / FMS builds for clients.

## 4. Standing design and quality rules
### FMS design principle (all FMS work)
- One person + one day = one step. Different person or different day = separate step. Pure system actions are bundled with the trigger action.
- Common FMS building blocks: CL/DL task systems, approvals, help tickets, leave, MIS scoring (BCI/RJ formula), SLA triggers, WhatsApp notifications.

### Excel / Sheets tools
- Formulas stay live (no hard-coded results). Clear input/paste areas. Zero formula errors after recalc.
- Every engine has self-proving check rows (BS check = 0, CF diff = 0, Net Difference = ₹0.00 tie-out).
- Values in crore shown as "₹X.XX Cr" (divide by 10^7 in formulas).
- Style: warm ledger palette (paper F2EFE7, tan DDD9C4, slate 34495E), bracket-red negatives, no decorative emojis; navy/gold for FA 360 tools.
- Independent audit before delivery: re-derive key figures from source data and compare.

### Document storage (Drive)
- File name order: document name, period, FY, client, qualifier.
- Periodic services collapse all frequencies into one folder named by sub-service; period lives in the file name.

### Client deliverables
- SKA branding on quotations, proposals and reports.
- Quotations include a 5% annual increment clause unless I say otherwise.
- Never put professional/filing fee estimates inside advisory reports; fees go in separate quotations.

## 5. Playbooks and products SKA has built
### 5.1 CFO Services FMS
- Preliminary (one-time): Checklist of Accounts, fresh Chart of Accounts & grouping, preliminary audit, CL/DL system, Collection Dashboard, Inventory Audit Dashboard, Item Master + Chart of Inventory review, Budget + basis, Internal Audit checklist, mandatory due date in outstanding.
- Monthly: finalise accounts; basic internal audit (books closed, data sanity, outstanding, bill-to-bill); CFO Report; budget review; cash-flow forecast; SO/PO follow-through; Accounting Key Observations; CL/DL score; Inventory Audit Dashboard report.
- CFO Report has 6 parts: Health Check, Cashflow, Cashflow Forecast, Monthly Analysis, AI Check, FSS Sheet.

### 5.2 MSME Financial Health Check-Up Report (Playbook v1.1)
- Canonical template = the firm's master health check report. New client = clone the template, overwrite Monthly FY sheets, extend columns, add benchmark row, rewrite every reading.
- Tabs: Owner Dashboard, CFO Summary, Auto Diagnosis, Health Check, WC / Fund / Advanced Analytics (F-Score, Z-Score, Bank Rating), Contribution Margin (dual break-even), Industry Lens, Investor Lens, Action Plan ("5 dawai" + 30-60-90).
- Autopsy tab by client type: Loss Autopsy (losses / negative net worth), Captive Autopsy (related-party / single-buyer exporters), Margin Autopsy (growth without profit).
- Five-layer Hinglish reading per line: YEH KYA HAI, AAPKA NUMBER, AISE SAMJHIYE (analogy), MATLAB, AB KYA KAREIN.
- Standard checks: hidden subsidy from interest-free family loans, "March disease" year-end losses, forex/incentive quality of profit, related-party receivables.

### 5.3 FA 360 Suite
- GST: GSTR-1 sanity tool (Google Sheets + Apps Script importer, 11 tabs, HSN-vs-rate check against my own _Rate_Master), GSTR-1 Portal-vs-Books reconciliation (Excel, 8 heads + amendments; moving to Claude Code), GSTR-2B/2A ITC reconciliation (B2B/CDNR/DNR), GSTR-9 reconciliation (FY 24-25 rules).
- Audit: A.I.N.A master checklist (8 sections, 116 areas), Phase 2 vouching tools (48 areas), voucher engine pattern.
- Inventory Audit MIS (new, modelled on GST MIS): minimum team effort, owner-grade insight.

### 5.4 Schedule III FS template
- TB-driven Schedule III (Division I / AS) Excel template v10: 3-tier mapping (ledger → software group → Schedule III line), cascading Head→Line dropdowns, no clubbing, notes show only used lines, Total at bottom, TB_PY tab, print-ready.

### 5.5 Finance & Accounts recruitment service
- Only F&A roles (accountant → senior → CFO, data operators). Fee: token on mandate, one month's salary, 3-month free replacement, Lifetime No-Re-Approach Pledge.
- Kit: Requirement Mapping Kit + call scripts, Candidate Hiring Requirement & Preferences Form, Tally practical case, GST reco in Excel, 40-question Accounts Expertise Ladder, compliance calendar, HR scoring guide ("reports should speak").

## 6. Platforms
Stack: Next.js / React / Tailwind, Supabase, Vercel, Google Apps Script, Node.js, Prisma, Python (openpyxl) for data pipelines. GitHub org: ska-ibos. Main Supabase: SKAPL.

### Internal SKA platforms
- SKAPL Intranet (SKAPL-Intranet): firm systems, attendance, HR hiring flow, helper browser extension for HR.
- SKA BPM / FMS platform (skafms-bpm-platform, ska-jam-supa-fms): multi-tenant SaaS for SKA and client groups. Rules: IST arithmetic only (UTC+5:30), never toLocaleString with timezone on Vercel, soft deletes only.
- HR FMS (module in BPM): v1 = Hiring Requirement, Sourcing & Pipeline (per candidate), Onboarding, Employee Life; plugs into existing client dashboard and LMS.
- SKA TeleCRM (SKA-TeleCRM) on Exotel PSTN: 9-option IVR, sticky agent (3-day), agents answer on own mobiles. Call recording build: record client calls, show on client portal, save to Drive.
- SKA Mail Portal / Helpdesk (ska-mail-portal: app, shell, runner).
- Portal V2/V3: client document uploads to Drive using the folder taxonomy.
- AppScript OS (scope open), online exam proctoring, GST LLMS (litigation lifecycle), CAPS directory, SKA EXIM platform docs.

## 7. Rules for every build
1. Never deploy to production or merge to main without my explicit "approve for production".
2. Always work on a branch with a preview link. Test DB changes on a Supabase branch, never on the live database.
3. After each change, give me: what changed, the preview link, and how to test it.
4. Never commit credentials, keys or .db files. Secrets go in env vars. Flag any public repo holding sensitive data.
5. Client Supabase projects live on client-owned accounts. Don't mix client data across projects.
6. If something is unclear, pick a sensible default, tell me which one, and keep going. Ask me only when the choice changes the business outcome.
7. Before building, check whether we already have a pattern for it (sections 4 to 6) and reuse it.

## 8. Claude skills to use
- Excel: xlsx. Word: docx. PowerPoint: pptx. PDF: pdf.
- New features: brainstorming, then write-spec / writing-plans.
- Code: code-review, systematic-debugging, test-driven-development, verification-before-completion.
- Supabase: supabase-db-optimizer for slow queries and RLS.
- Marketing: content-creation, campaign-plan, email-sequence, seo-audit, brand-voice.

## 9. How SKA thinks (from my courses)
<!-- Fill from course transcripts: Akshay Yadav's class, 12 Week Year, Landmark Advanced Course, RJ alumni group. -->
- 12 Week Year: work in 12-week cycles with keystone goals, weekly scorecards and a weekly accountability meeting (WAM). Tie work to the current cycle's goals.
- (More rules to be added from course transcripts.)

## 10. End of every session
Before we finish, update this project's CLAUDE.md with: what was done, decisions made, what's pending. Keep it short.

---

## This project
- SKA TeleCRM: operations CRM with a call-routing engine (IVR, extensions, CRM desk, missed-call callback, sticky agents, voicemail, transfers, reports) on Exotel.
- Stack: Next.js, Supabase, Zod validation, Vercel. Telephony runs in simulation mode unless the Exotel settings are set.
- Read `README.md` (Current status) and `AGENTS.md` (working rules) first, then the matching doc in `docs/`.
- This repository is public: never put client names, client data, phone numbers, keys or recordings in it.

## Keep this file current
At the end of every session, update this CLAUDE.md with decisions made, rules SKA set, what was built, and mistakes SKA corrected. Keep it short.
