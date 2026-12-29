# Paisawise — Finance Tracker

Minimal, offline-first personal finance tracker PWA built in plain HTML, CSS, and JavaScript — no frameworks, no Tailwind, no build step, and no external CDN scripts. All fonts and icons are stored locally.

## Features

- **Responsive single app:** Bottom tab bar, floating `+` button, and bottom sheet on phone (`< 900px`); persistent sidebar, two-column workspace, and right-hand side panel on laptop (`≥ 900px`, docked at `≥ 1440px`). Light and dark themes.
- **Today view:** Daily spend total, entry count, 30-day average & daily safe-to-spend pacing bar, income/transfer totals, **Today by tag** (main tag only, muted tag dots), **Bills due** one-tap logging card, clickable **Account balances** (with kind icons and total), and scannable datewise transaction rows with sticky day headers, type badge, account name, payment mode (`UPI` / `Cash` / `Card`), ordered tags, and quick repeat on desktop hover.
- **Add / edit / delete transactions:**
  - Expense, Income, and Transfer support with `UPI` / `Cash` / `Card` payment mode; remembers your last-used account and payment mode per type.
  - Inline math in **Amount** (`120+45*2`, plus a `+` helper button for mobile keypads) and `Today` / `Yday` date quick-picks.
  - History auto-suggest on **Spent on** / **Received from** (pre-fills account, payment mode, and tags) and a live duplicate-entry warning hint.
  - Multiple tags per transaction — the **first tag is the main tag** and is the only one counted in budgets, tag breakdowns, and percentages. Inline `+ new tag` creation (auto-saved if you submit directly).
  - Live **After this** balance preview while typing (reverses the old entry cleanly when editing, and shows Indian-grouped formatting for amounts `≥ ₹1,000`).
  - One-tap **Repeat today** inside Edit Transaction (or hover icon on desktop) and soft delete with a 5.5s **Undo** toast.
- **Month & Year / Indian FY view:**
  - **Month | Year** toggle with `<` / `>` switcher, **Income** vs. **Total spent** (with month-over-month delta chip), Net, **Most spent on**, **Largest expense**, and Transfers.
  - **Monthly overview** with Income vs. Total spent bars, **Bars | Heatmap** toggle, Y-axis scale, hairline gridlines, and tap/hover inline readout.
  - **By payment mode** (`UPI` / `Card` / `Cash`) and **Spending by tag** (with month-over-month deltas) — both clickable to filter!
  - Search bar (searches notes, account, payment mode, and **all** tags), transaction type filter (`Expense` / `Income` / `Transfer`), account filter, mode filter, **Clear filters**, and filtered **Export CSV**.
  - **Year / Indian FY (`Apr–Mar`)** 12-month Income vs. Expense bar chart with axis/gridlines, tap/hover readout, savings rate %, average monthly spend, top tags, payment-mode split, and Year CSV export.
- **Budgets:** Add, edit, and soft-delete monthly tag limits (main tag only), **80% approaching warning** state, over-budget sorting and alerts, optional **unspent rollover** from the previous month, **Copy from previous month**, and daily pacing (`₹X/day left`) for the current month.
- **Accounts, tags & recurring bills:** Opening balance support (allows `0` and negatives for credit cards), account kind icons (`Bank` / `UPI` / `Cash` / `Credit Card` / `Wallet` / `Other`), `↑`/`↓` reordering for accounts and tags, **Adjust balance** reconciliation inside Edit account, and local **Recurring bills** (rent, utilities, broadband, subscriptions — Log / Edit / Skip with Undo).
- **Privacy mask & global search:** One-tap `Hide / Show amounts` (`₹•••••`) toggle and `Ctrl+K` global search & quick-actions palette across all months.
- **In-app reminders & monthly summary:**
  - 5 editable daily IST reminder slots (`09:00`, `13:00`, `16:00`, `19:00`, `21:30` default) with master and per-slot toggles — shown even if you've already logged transactions that day.
  - Monthly summary banner on the 1st of each month (IST) summarizing the previous month's spend, income, net, top main tag, and over-budget count.
- **Offline-first sync & queue inspector:**
  - IndexedDB local store (`paisawise_finance_v1`) with atomic offline mutation outbox (`outbox` coalescing, FK-ordered push, parallel delta pulls, and `keepalive` flush on backgrounding), plus an expandable **Pending queue** inspector in Settings with per-item **Retry** and two-tap **Discard**.
  - Service Worker (`sw.js`) caches the local app shell and never intercepts `*.supabase.co`.
  - Quick-add PWA manifest shortcut (`./?action=add`), dynamic `theme-color`, persistent storage request, retryable sync-error banner, and in-Settings **Install app** button when supported by the browser.
- **Backup & export:** All, filtered (Month/Year), and date-range CSV export (UTF-8 BOM + spreadsheet formula-injection protection), plus full JSON backup export/restore (including local recurring bills and budget rollover settings).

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
  store.js                  IndexedDB store, date index, startup cache, offline outbox
  ledger.js                 Balance, month, budget, CSV, and JSON backup logic
  sync.js                   Supabase Auth, FK-ordered push, parallel delta pull
  ui-forms.js               Transaction drawer and Account/Tag/Budget modals
  notifications.js          In-app daily reminders and 1st-of-month summary
  app.js                    Auth gate, routing, views, theme, SW registration
  reports.js                On-demand Month and Year / FY reports
  settings.js               On-demand Settings renderer
  gate.js                   Optional local PIN screen
  planner.js                Planner views and forms
  planning.js               Planner calculations, quick entry and report data
  statement.js              Bank CSV parsing and import preview
  monthly-pdf.js            Offline PDF generation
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

   For every release that changes cached files, increment the version in `CACHE_NAME` in `sw.js`. Keep `APP_SHELL` in sync with the published files. The browser serves those files from cache until a new worker installs successfully. Reload after the update notification.

## Startup and offline data

The first launch upgrades the local IndexedDB database to version 2. Close other tabs running the old app if prompted. No Supabase schema changes are required.

For tables with 500–50,000 transactions or transaction-tag links, the app keeps a local copy in IndexedDB for faster reads. Always use FinanceStore for writes. Each write invalidates the affected copy in the same transaction, and a background task refreshes it after two seconds without changes. Sign-out clears the copies with the rest of the local data.

When the transaction copy is unavailable, Today can show a read-only preview from the date index while history loads. Balances and editing wait for the complete history. Both on-demand modules are included in the offline app shell.

## Planner and quick entry

Open **Today → Planner & insights** to review spending changes, budget projections, savings goals, shared expenses, loan installments, card limits, scheduled payments and net worth. Save a net worth snapshot to track changes by date. The planner includes active accounts and separately tracked assets and debts. Avoid entering the same balance twice.

- Try `Coffee 120 cash #Food @Pocket` or `income Salary 40000 @Main_Bank` in Quick entry. Use existing tag and account names. The transaction editor opens for review. Templates also open in the editor.
- Equal splits assume you paid. The other shares become receivables and indivisible paise stay with your share. Updating a goal, EMI or personal balance only updates the plan. Record actual money movements separately.
- A card needs a Credit Card account. Outstanding amounts use negative account balances and may differ from the statement. The calendar estimates the next payment only. The daily planning figure excludes card estimates to avoid counting recorded purchases twice.
- **Reports** compares the selected dates with the preceding period of equal length. The monthly summary banner prepares the previous month's report locally when enabled. Download a PDF for visual review or CSV for spreadsheet use. PDF pages are rendered as images.
- **Settings → Bank CSV & reconciliation** compares account balances with actual balances. For import, use a comma-delimited UTF-8 file with Date, Description and Debit/Credit columns or a signed Amount column. Negative values represent expenses. Dates use YYYY-MM-DD or DD/MM/YYYY. Review payment mode and tags, skip transfers, and check possible duplicates before confirming. Confirmed entries join the normal transaction sync queue.
- **Settings → Backup reminders & app lock** sets reminders, checks an exported JSON file's timestamp and row counts, and manages the optional 6–12 digit PIN. The PIN covers this browser on reload or when the page is hidden. It does not encrypt data, protect exported files or replace sign-in.

**Before signing out, export JSON.** Planner records and templates are device-local. Signing out clears them along with local bills. Restoring JSON merges planner items by ID. PINs and reminder preferences are excluded. A download request alone cannot confirm that a file was saved.

### Local regression checks

Run `node tests/planner.cjs` with Chrome and `playwright-core` available to Node. The test starts a temporary loopback server, blocks external HTTPS calls and exercises desktop and mobile-width layouts offline with synthetic data.

## Keyboard Shortcuts

- `N` — Open Add transaction (when not typing in an input)
- `Ctrl+K` / `Cmd+K` — Global search & quick actions
- `/` — Focus Month search (or open global search from other tabs)
- `[` / `]` — Previous / next month (or year in Year view)
- `1`–`4` — Switch tabs (Today, Month, Budgets, Settings)
- `P` — Toggle privacy mask (`₹•••••`)
- `Ctrl+Enter` / `Cmd+Enter` — Save inside Add/Edit Transaction drawer
- `?` — Show keyboard shortcuts legend
- `Esc` — Close open modal, command palette, or drawer
