# Paisawise — Finance Tracker

Minimal, offline-first personal finance tracker PWA built in plain HTML, CSS, and JavaScript — no frameworks, no Tailwind, no build step, and no external CDN scripts. All fonts and icons are stored locally.

## Features

- **Responsive single app:** Bottom tab bar, floating `+` button, and bottom sheet on phone (`< 900px`); persistent sidebar, two-column workspace, and right-hand side panel on laptop (`≥ 900px`, docked at `≥ 1440px`). Light and dark themes.
- **Today view:** Daily spend total, entry count, income/transfer totals, **Today by tag** (main tag only), live **Account balances** (with total across accounts), and scannable transaction rows showing type badge (`Expense` / `Income` / `Transfer`), account name, payment mode (`UPI` / `Cash` / `Card`), and ordered tags.
- **Add / edit / delete transactions:**
  - Expense, Income, and Transfer support with `UPI` / `Cash` / `Card` payment mode.
  - Multiple tags per transaction — the **first tag is the main tag** and is the only one counted in budgets, tag breakdowns, and percentages. Inline `+ new tag` creation (auto-saved if you submit directly).
  - Live **After this** balance preview while typing (reverses the old entry cleanly when editing, and shows Indian-grouped formatting for amounts `≥ ₹1,000`).
  - One-tap **Repeat today** inside Edit Transaction and soft delete with inline confirmation.
- **Month view:**
  - `<` / `>` month switcher, **Income** vs. **Total spent**, Net, **Most spent on** (top main tag), **Largest expense**, and Transfers.
  - **Monthly overview** with pure CSS Income vs. Total spent bars, daily spending bar chart across all days of the month, average daily spend, and peak day.
  - **By payment mode** breakdown (`UPI` / `Card` / `Cash`).
  - **Spending by tag** percentage bars (main tag only), tag filter chips, account filter dropdown, search bar, and day-grouped transaction list.
- **Budgets:** Add, edit, and soft-delete monthly tag limits (tracked by main tag only), over-budget sorting and alerts, **Copy from previous month**, and daily pacing (`₹X/day left`) for the current month.
- **Accounts:** Opening balance support (allows `0` and negatives for credit cards) with live balance calculation (`opening + income − expense − transfers out + transfers in`).
- **In-app reminders & monthly summary:**
  - 5 editable daily IST reminder slots (`09:00`, `13:00`, `16:00`, `19:00`, `21:30` default) with master and per-slot toggles — shown even if you've already logged transactions that day.
  - Monthly summary banner on the 1st of each month (IST) summarizing the previous month's spend, income, net, top main tag, and over-budget count.
- **Offline-first sync:**
  - IndexedDB local store (`paisawise_finance_v1`) with atomic offline mutation outbox (`outbox` coalescing, FK-ordered push, parallel delta pulls, and `keepalive` flush on backgrounding).
  - Service Worker (`sw.js`) caches the local app shell and never intercepts `*.supabase.co`.
  - Dynamic `theme-color`, persistent storage request, retryable sync-error banner, and in-Settings **Install app** button when supported by the browser.
- **Backup & export:** CSV export (UTF-8 BOM + spreadsheet formula-injection protection) and full JSON backup export/restore.

## Tech Stack

- **Frontend:** Vanilla HTML, CSS, JavaScript (IIFE modules, no bundler)
- **Local assets:** Plus Jakarta Sans & JetBrains Mono (`.woff2`), inline SVG UI icons, local PNG/SVG PWA icons
- **Backend:** Supabase Auth + PostgREST (`finance_` tables, integer paise `BIGINT`, soft delete `deleted_at`, server-maintained `updated_at`, Row Level Security on every table)
- **Offline:** IndexedDB + Service Worker + Web App Manifest

## Project Structure

```text
index.html                  Single responsive app shell
styles.css                  Design tokens (light/dark) and responsive layouts
manifest.webmanifest        PWA manifest
sw.js                       App-shell Service Worker
fonts/                      Local woff2 fonts
icons/                      Local SVG/PNG PWA icons
js/
  format.js                 Paise <-> INR formatting, IST helpers, escaping
  store.js                  IndexedDB store, tx-tag index, offline outbox
  ledger.js                 Balance, month, budget, CSV, and JSON backup logic
  sync.js                   Supabase Auth, FK-ordered push, parallel delta pull
  ui-forms.js               Transaction drawer and Account/Tag/Budget modals
  notifications.js          In-app daily reminders and 1st-of-month summary
  app.js                    Auth gate, routing, views, theme, SW registration
supabase/
  schema.sql                finance_* tables, constraints, triggers, RLS, indexes
  add_payment_mode.sql      Non-destructive migration for payment_mode
PLAN.md                     Architecture notes and future backlog
```

## Setup

1. **Database:** Run `supabase/schema.sql` in your Supabase **SQL Editor**. (If upgrading from an earlier schema without `payment_mode`, run `supabase/add_payment_mode.sql`.)
   - Uses only `finance_`-prefixed tables and never touches existing tables.
   - Frontend uses only the Supabase publishable/anon key — never `service_role`.
2. **Run locally:** Serve this folder over `http://localhost` (required for Service Worker):
   ```bash
   npx serve .
   # or
   python -m http.server 8000
   ```
3. **Deploy:** Host directly on **GitHub Pages** (`main` → `/ (root)`). All asset paths are relative (`./`), so it works at root or inside a subdirectory.

## Keyboard Shortcuts

- `N` — Open Add transaction (desktop, when not typing in an input)
- `Esc` — Close open modal or drawer
