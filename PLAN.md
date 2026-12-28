# Paisawise Finance Tracker PWA — Build Plan

All code lives inside `financetracker/`. `reference/` is read-only.

## 1. UI & Design System

Source: `stitch_minimal_personal_finance_pwa/` (`paisawise_design_system.md` and 12 phone/laptop screens).

- **Stack:** Plain HTML, CSS, and classic JS (IIFE modules exposing globals, matching `QuietPulse` and `PersonalGymWebsite`). No Tailwind, no build step, no CDN scripts.
- **Local assets:**
  - Fonts copied into `financetracker/fonts/` from `reference/ChromeExt-Todoist-main/fonts/`: `plus-jakarta-sans-{400,600,700}.woff2` and `jetbrains-mono-{400,500}.woff2` (local monospace substitute for Red Hat Mono).
  - Crisp inline SVG icons (zero external icon fonts).
  - Local PWA icons under `financetracker/icons/` (`icon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`).
- **Colors & tokens:**
  - Light: ground `#FAFAF9`, surface `#FFFFFF`, subtle `#F3F3F1`, text `#111111`, muted `#6E6E73`, border `#E5E5E5`, accent `#2F6F4E` (subtle `#EBF3EE`), danger `#B42318` (subtle `#FEF3F2`), warning `#B54708` (subtle `#FFFAEB`).
  - Dark: ground `#111111`, surface `#1A1A1A`, subtle `#242426`, text `#F5F5F4`, muted `#8E8E93`, border `#2C2C2E`, accent `#3F8F66` (subtle `#182E22`), danger `#F04438` (subtle `#2D1514`), warning `#F79009` (subtle `#2B1D0A`).
  - Light/Dark toggle persisted in `localStorage` (`finance.theme`), defaulting to system preference.
- **One responsive app** (CSS media queries, single DOM):
  - **Phone (< 900px):** 16px padding, single column, fixed bottom tab bar (`Today`, `Month`, `Budgets`, `Settings`), floating `+` button, Add/Edit Transaction as bottom sheet.
  - **Laptop (≥ 900px):** Fixed `240px` left sidebar (`+ Add transaction` + `N` shortcut, nav items, sync status, theme toggle), two-column workspace (`320px–360px` summary column + fluid detail column, 24px gutters), Add/Edit Transaction as `400px` right-hand side panel.
- **No sample data & no "Forgot password":**
  - Zero hardcoded account names, tags, transactions, or amounts.
  - Clean empty states with direct actions (e.g. "Add your first account", "Nothing logged today yet").
  - Login screen has Email, Password (with show/hide toggle), Sign in, and Theme toggle only.
- **Indian rupee formatting:** `₹1,25,400`, `₹420`, `₹14,850.50` using `en-IN` grouping with `tabular-nums`, omitting `.00` for whole rupees.

## 2. File Structure (`financetracker/`)

```text
financetracker/
  PLAN.md
  index.html
  styles.css
  manifest.webmanifest
  sw.js
  fonts/                      # local woff2 fonts
  icons/                      # local PWA png icons (Step 4)
  js/
    format.js                 # paise <-> INR display/parsing, IST date/time helpers, UUID
    store.js                  # IndexedDB state + offline mutation outbox
    sync.js                   # Supabase Auth + delta pull + outbox push
    ledger.js                 # pure calculations: account balances, tag totals, budgets, monthly summary
    ui-forms.js               # add/edit transaction sheet/panel, account/tag/budget modals
    app.js                    # router, views (Login, Today, Month, Budgets, Settings), theme, shortcuts
    notifications.js          # in-app reminder/summary banner + Web Push subscription (Step 5)
  supabase/
    schema.sql                # finance_* tables, constraints, triggers, RLS, indexes
    add_payment_mode.sql      # safe ALTER migration for payment_mode
```

## 3. Supabase Backend & Security

- Same Supabase project (`https://guqxxjtljodtbvmegizg.supabase.co`) and publishable/anon key as `QuietPulse` and `PersonalGymWebsite`.
- Same password-grant + refresh-token REST auth flow (`/auth/v1/token?grant_type=password` and `grant_type=refresh_token`).
- Existing tables (`user_todos`, `user_gym`, etc.) are never touched.
- Frontend never uses `service_role`.
- All new objects are prefixed `finance_`.
- All monetary values are stored as integer paise (`BIGINT`). Example: `₹1,250.50` → `125050`.
- Every mutable table uses soft delete (`deleted_at TIMESTAMPTZ`) and server-maintained `updated_at TIMESTAMPTZ`.
- Row Level Security is enabled on every `finance_` table:
  - `SELECT`, `INSERT`, `UPDATE` restricted to `auth.uid() = user_id`.
  - `SELECT` does **not** filter `deleted_at IS NULL` so soft deletions sync to other devices.
  - No client `DELETE` policy (deletes are soft deletes via `UPDATE`).
- Composite foreign keys `(user_id, ref_id)` prevent cross-user references at the DB level.

### Tables (`supabase/schema.sql`)

| Table | Purpose | Key Rules |
| --- | --- | --- |
| `finance_accounts` | Accounts with `opening_balance_paise` (type UI removed; defaults to `upi`) | Balance = opening + income − expense − transfers out + transfers in |
| `finance_tags` | User-defined tags | Partial unique index on `(user_id, lower(trim(name)))` where active |
| `finance_transactions` | Expenses, income, transfers | `amount_paise > 0`, `payment_mode` (`upi` \| `cash` \| `card`, default `upi`), `occurred_on` (IST date), `occurred_at`, `to_account_id` required iff `transfer` |
| `finance_transaction_tags` | Join table for multiple tags per transaction | `UNIQUE (transaction_id, tag_id)`, `position = 0` is **main tag** (only it counts in budgets/percentages) |
| `finance_budgets` | Monthly tag spending limits | `UNIQUE (user_id, tag_id, month)` (`YYYY-MM`), `limit_paise > 0` |
| `finance_reminders` | 5 editable daily reminder slots | `UNIQUE (user_id, slot_number)` (1..5), defaults: `09:00`, `13:00`, `16:00`, `19:00`, `21:30` IST |
| `finance_settings` | Per-user prefs | `UNIQUE (user_id)`, master reminder toggle, monthly summary toggle & time, `last_dismissed_summary_month` |
| `finance_push_subscriptions` | Web Push device endpoints | `UNIQUE (user_id, endpoint)` |
| `finance_notification_log` | Push dedupe log (Edge Function writes) | `UNIQUE (user_id, kind, dedupe_key, channel)`, client `SELECT` only |

## 4. Core Business Rules

- **Multiple tags:** Users can pick or create multiple tags per transaction and reorder them (e.g. click/tap to move a tag first as `Main`, or drag/reorder arrows). Only the lowest-position active tag (`position = 0`, labeled `Main`) counts toward:
  - Today by tag breakdown
  - Month spending by tag & percentages
  - Budget progress bars and over-budget alerts
  - Monthly summary top tag
  - Month view tag filter defaults to matching the main tag (secondary tags are still shown on each transaction row and edited cleanly).
- **Transfers:** Require `account_id` (from) and `to_account_id` (to), different accounts. Transfers update both account balances and do **not** count as income, expense, or budget spend.
- **Edit & delete transactions:** Clicking/tapping any transaction opens the Add/Edit panel/sheet pre-filled with amount, description, type, account(s), ordered tags, date & time, plus a soft-delete button with confirmation.
- **Budgets CRUD:** Add, edit, and soft-delete budgets per tag for the selected month (`YYYY-MM`). Includes a "Copy from previous month" helper when the current month has no budgets yet.
- **Accounts:** Add, edit (name, kind, opening balance), and soft-delete accounts. Shows live computed balance alongside opening balance in Settings.
- **5 Daily reminders:** Seeded automatically on first login for a user (09:00, 13:00, 16:00, 19:00, 21:30 IST). Each slot's time and enabled toggle are editable, plus a master toggle. Reminders fire **even if transactions are already logged today**.
- **Monthly summary on the 1st:** Summarizes the previous calendar month (IST): total income, total expenses, net saved, top main tag, and any over-budget tags.
- **CSV Export:** Exports all non-deleted transactions (date, time, type, description, amount in rupees, main tag, all tags, account, to account).

## 5. Offline-First & Sync Design

- **Storage:** IndexedDB database `paisawise_finance_v1` with object stores for each synced table plus `outbox` and `meta` (`lastSyncByTable`). `localStorage` holds only `finance.session` and `finance.theme`.
- **Write path:** Every create/edit/soft-delete immediately updates IndexedDB and appends/coalesces an entry in `outbox`, marks the row as `syncPending` in UI, and schedules a debounced push if online.
- **Push order:** `finance_accounts`, `finance_tags` → `finance_transactions` → `finance_transaction_tags`, `finance_budgets` → `finance_reminders`, `finance_settings`.
- **Pull path:** Incremental fetch per table using `updated_at=gte.<cursor - 5s>`, ordered by `updated_at.asc`, paginated safely. Includes soft-deleted rows. Skips overwriting any record that currently has a pending local outbox entry.
- **Timestamps:** Server `BEFORE INSERT OR UPDATE` trigger sets `updated_at = now()` so device clock skew cannot hide rows from incremental pulls.
- **Sync triggers:** Sign-in, app startup, `online` event, tab focus (30s cooldown), 1.5s after local mutation, and manual Sync button.
- **Service Worker (`sw.js`):** Caches local app shell (HTML, CSS, JS, fonts, icons, manifest). Never intercepts `*.supabase.co` or non-GET requests. Handles `push` and `notificationclick` events in Step (5).

## 6. In-App Notifications

- **In-app banner:** Runs while the app is open; checks current IST time against enabled daily reminder slots (fires once per slot per IST day until dismissed, even if transactions are already logged) and checks if today is the 1st of the month (shows previous month summary banner until dismissed for that month, persisted via `finance_settings.last_dismissed_summary_month`).
- **Web Push removed** per user request (no VAPID keys, Edge Function, or `pg_cron` setup required).

## 7. Build Order & Checkpoints

1. **Step 1 (done):** `PLAN.md`, `supabase/schema.sql`, and `supabase/cron.sql` template.
2. **Step 2 (done):** Base responsive shell, local fonts/icons, theme toggle, login (no Forgot password), Settings (accounts with opening balance, tags, sign out), IndexedDB store with `txTagLinksByTx` index, Today view (live `Account balances` + total, `UPI`/`Cash`/`Card` payment mode, clear type + bank name transaction rows), Add/Edit/Delete transaction with multiple tags (first = main), live balance-after preview, and inline tag auto-save.
3. **Step 3 (done):** Month view (month switcher, income/expense/net summary, spending-by-tag percentages using main tag only, tag filter chips, search box, grouped day list), Budgets view (add/edit/delete, copy from previous month, over-budget sorting & alerts using main tag only), and CSV export (UTF-8 BOM + formula-injection protection).
4. **Step 4 (done):** PWA `manifest.webmanifest`, local PNG/SVG icons (`icon-192`, `icon-512`, `icon-maskable-512`, `apple-touch-icon`, `icon.svg`), Service Worker (`sw.js`) app-shell caching (never intercepts Supabase), dynamic `theme-color`, `keepalive` push flush on backgrounding, persistent storage request, and retryable sync-error banner.
5. **Step 5 (done):** In-app reminder & 1st-of-month summary banners (`js/notifications.js`) and editable 5 daily IST reminder slots (`09:00`, `13:00`, `16:00`, `19:00`, `21:30`). Web Push, Edge Function, and `pg_cron` removed per user request.

## 8. Shipped Post-Step 5 Updates & Optional Next Steps

**Shipped (no Supabase schema changes required):**
- Clickable account balances (Today → Month account filter) and clickable payment-mode / tag filters in Month view, plus transaction **Type** filter and search across notes, accounts, payment modes, and all tags.
- **Year / Indian FY (`Apr–Mar`) trends view** with 12-month Income vs. Expense bars, Y-axis gridlines, tap/hover readouts, savings rate %, and Year CSV export.
- **Month spending calendar heatmap** toggle (`Bars | Heatmap`), daily chart axis/gridlines/tap readout, and month-over-month delta badges.
- **Today pacing:** 30-day daily average and safe-to-spend daily budget pace bar, sticky day headers, muted tag dots, account kind icons, and desktop hover quick-repeat.
- **Recurring bills** (rent, utilities, broadband, subscriptions — Log / Edit / Skip with Undo) and **Budget rollover + 80% warning**, stored locally in IndexedDB `meta` and included in JSON backup export/restore.
- **Balance reconciliation** (`Adjust balance` inside Edit account), **Undo toast on delete**, **Privacy mask toggle** (`₹•••••`), **Quick-add PWA shortcut** (`./?action=add`), **Sync queue inspector** (Retry / Discard), **Filtered & date-range CSV export**, **History auto-suggest**, **Inline math in Amount**, **Date quick-picks**, **Last-used account/mode defaults**, **Duplicate-entry warning**, **Reorder accounts & tags** (`sort_order`), **Collapsible Settings accordions**, **Global search (`Ctrl+K`)**, and expanded keyboard shortcuts (`/` `[` `]` `1–4` `P` `?` `Ctrl+Enter`).

**Optional future step (requires Supabase SQL migration):**
- Move local **Recurring bills** and **Budget rollover** settings from IndexedDB `meta` into `finance_` tables for cross-device sync.
