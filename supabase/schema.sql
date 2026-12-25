-- ============================================================================
-- Paisawise Finance Tracker — Supabase Schema (Step 1)
-- ============================================================================
-- Safe to run on the existing Supabase project:
--   - Does NOT touch user_todos, user_gym, or any other existing table.
--   - Every object is prefixed with finance_.
--   - Money is stored in integer paise (BIGINT). Example: ₹1,250.50 = 125050.
--   - Soft delete (deleted_at) and server-maintained updated_at on every table.
--   - Row Level Security (RLS) enabled on every table.
--   - Re-runnable (IF NOT EXISTS / DROP POLICY IF EXISTS / CREATE OR REPLACE).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Shared trigger to keep updated_at monotonic on the server clock for delta sync.
CREATE OR REPLACE FUNCTION public.finance_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. finance_accounts
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_accounts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name                  TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 80),
  kind                  TEXT NOT NULL DEFAULT 'bank'
                        CHECK (kind IN ('bank', 'cash', 'credit', 'upi', 'wallet', 'other')),
  opening_balance_paise BIGINT NOT NULL DEFAULT 0,
  sort_order            INTEGER NOT NULL DEFAULT 0,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at            TIMESTAMPTZ,
  UNIQUE (user_id, id)
);

CREATE INDEX IF NOT EXISTS finance_accounts_sync_idx
  ON public.finance_accounts (user_id, updated_at);

CREATE UNIQUE INDEX IF NOT EXISTS finance_accounts_active_name_uidx
  ON public.finance_accounts (user_id, lower(trim(name)))
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS finance_accounts_touch_updated_at ON public.finance_accounts;
CREATE TRIGGER finance_accounts_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_accounts
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_accounts_select ON public.finance_accounts;
CREATE POLICY finance_accounts_select ON public.finance_accounts
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_accounts_insert ON public.finance_accounts;
CREATE POLICY finance_accounts_insert ON public.finance_accounts
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_accounts_update ON public.finance_accounts;
CREATE POLICY finance_accounts_update ON public.finance_accounts
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 2. finance_tags
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_tags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  name        TEXT NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 60),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  UNIQUE (user_id, id)
);

CREATE INDEX IF NOT EXISTS finance_tags_sync_idx
  ON public.finance_tags (user_id, updated_at);

CREATE UNIQUE INDEX IF NOT EXISTS finance_tags_active_name_uidx
  ON public.finance_tags (user_id, lower(trim(name)))
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS finance_tags_touch_updated_at ON public.finance_tags;
CREATE TRIGGER finance_tags_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_tags
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_tags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_tags_select ON public.finance_tags;
CREATE POLICY finance_tags_select ON public.finance_tags
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_tags_insert ON public.finance_tags;
CREATE POLICY finance_tags_insert ON public.finance_tags
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_tags_update ON public.finance_tags;
CREATE POLICY finance_tags_update ON public.finance_tags
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 3. finance_transactions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_transactions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  type          TEXT NOT NULL CHECK (type IN ('expense', 'income', 'transfer')),
  amount_paise  BIGINT NOT NULL CHECK (amount_paise > 0),
  description   TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 200),
  account_id    UUID NOT NULL,
  to_account_id UUID,
  payment_mode  TEXT NOT NULL DEFAULT 'upi' CHECK (payment_mode IN ('upi', 'cash', 'card')),
  occurred_on   DATE NOT NULL,
  occurred_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ,
  UNIQUE (user_id, id),
  FOREIGN KEY (user_id, account_id) REFERENCES public.finance_accounts(user_id, id),
  FOREIGN KEY (user_id, to_account_id) REFERENCES public.finance_accounts(user_id, id),
  CONSTRAINT finance_transactions_transfer_check CHECK (
    (type = 'transfer' AND to_account_id IS NOT NULL AND to_account_id <> account_id)
    OR (type <> 'transfer' AND to_account_id IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS finance_transactions_sync_idx
  ON public.finance_transactions (user_id, updated_at);

DROP INDEX IF EXISTS public.finance_transactions_date_idx;
CREATE INDEX IF NOT EXISTS finance_transactions_date_idx
  ON public.finance_transactions (user_id, occurred_on DESC, occurred_at DESC)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS finance_transactions_touch_updated_at ON public.finance_transactions;
CREATE TRIGGER finance_transactions_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_transactions
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_transactions_select ON public.finance_transactions;
CREATE POLICY finance_transactions_select ON public.finance_transactions
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_transactions_insert ON public.finance_transactions;
CREATE POLICY finance_transactions_insert ON public.finance_transactions
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_transactions_update ON public.finance_transactions;
CREATE POLICY finance_transactions_update ON public.finance_transactions
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 4. finance_transaction_tags
--    Multiple tags per transaction.
--    Lowest position among non-deleted rows (position = 0) is the MAIN tag;
--    only the main tag counts in budgets and spending percentages.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_transaction_tags (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  transaction_id UUID NOT NULL,
  tag_id         UUID NOT NULL,
  position       INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ,
  UNIQUE (transaction_id, tag_id),
  FOREIGN KEY (user_id, transaction_id) REFERENCES public.finance_transactions(user_id, id),
  FOREIGN KEY (user_id, tag_id) REFERENCES public.finance_tags(user_id, id)
);

CREATE INDEX IF NOT EXISTS finance_transaction_tags_sync_idx
  ON public.finance_transaction_tags (user_id, updated_at);

CREATE INDEX IF NOT EXISTS finance_transaction_tags_tx_idx
  ON public.finance_transaction_tags (transaction_id, position)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS finance_transaction_tags_touch_updated_at ON public.finance_transaction_tags;
CREATE TRIGGER finance_transaction_tags_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_transaction_tags
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_transaction_tags ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_transaction_tags_select ON public.finance_transaction_tags;
CREATE POLICY finance_transaction_tags_select ON public.finance_transaction_tags
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_transaction_tags_insert ON public.finance_transaction_tags;
CREATE POLICY finance_transaction_tags_insert ON public.finance_transaction_tags
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_transaction_tags_update ON public.finance_transaction_tags;
CREATE POLICY finance_transaction_tags_update ON public.finance_transaction_tags
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 5. finance_budgets (one row per user + tag + month 'YYYY-MM')
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_budgets (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  tag_id      UUID NOT NULL,
  month       TEXT NOT NULL CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  limit_paise BIGINT NOT NULL CHECK (limit_paise > 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  UNIQUE (user_id, tag_id, month),
  FOREIGN KEY (user_id, tag_id) REFERENCES public.finance_tags(user_id, id)
);

CREATE INDEX IF NOT EXISTS finance_budgets_sync_idx
  ON public.finance_budgets (user_id, updated_at);

DROP INDEX IF EXISTS public.finance_budgets_month_idx;
CREATE INDEX IF NOT EXISTS finance_budgets_month_idx
  ON public.finance_budgets (user_id, month)
  WHERE deleted_at IS NULL;

DROP TRIGGER IF EXISTS finance_budgets_touch_updated_at ON public.finance_budgets;
CREATE TRIGGER finance_budgets_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_budgets
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_budgets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_budgets_select ON public.finance_budgets;
CREATE POLICY finance_budgets_select ON public.finance_budgets
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_budgets_insert ON public.finance_budgets;
CREATE POLICY finance_budgets_insert ON public.finance_budgets
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_budgets_update ON public.finance_budgets;
CREATE POLICY finance_budgets_update ON public.finance_budgets
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 6. finance_reminders (5 editable daily reminder slots in IST)
--    Defaults seeded on first login: 09:00, 13:00, 16:00, 19:00, 21:30 IST.
--    Sent even if the user has already logged transactions that day.
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_reminders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  slot_number SMALLINT NOT NULL CHECK (slot_number BETWEEN 1 AND 5),
  time_ist    TEXT NOT NULL CHECK (time_ist ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  enabled     BOOLEAN NOT NULL DEFAULT true,
  label       TEXT NOT NULL DEFAULT '' CHECK (char_length(label) <= 60),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  UNIQUE (user_id, slot_number)
);

CREATE INDEX IF NOT EXISTS finance_reminders_sync_idx
  ON public.finance_reminders (user_id, updated_at);

DROP TRIGGER IF EXISTS finance_reminders_touch_updated_at ON public.finance_reminders;
CREATE TRIGGER finance_reminders_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_reminders
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_reminders_select ON public.finance_reminders;
CREATE POLICY finance_reminders_select ON public.finance_reminders
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_reminders_insert ON public.finance_reminders;
CREATE POLICY finance_reminders_insert ON public.finance_reminders
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_reminders_update ON public.finance_reminders;
CREATE POLICY finance_reminders_update ON public.finance_reminders
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 7. finance_settings (one row per user)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_settings (
  id                           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  reminders_enabled            BOOLEAN NOT NULL DEFAULT true,
  monthly_summary_enabled      BOOLEAN NOT NULL DEFAULT true,
  monthly_summary_time         TEXT NOT NULL DEFAULT '09:00'
                               CHECK (monthly_summary_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  timezone                     TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  last_dismissed_summary_month TEXT
                               CHECK (last_dismissed_summary_month IS NULL
                                      OR last_dismissed_summary_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                   TIMESTAMPTZ,
  UNIQUE (user_id)
);

CREATE INDEX IF NOT EXISTS finance_settings_sync_idx
  ON public.finance_settings (user_id, updated_at);

DROP TRIGGER IF EXISTS finance_settings_touch_updated_at ON public.finance_settings;
CREATE TRIGGER finance_settings_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_settings
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_settings_select ON public.finance_settings;
CREATE POLICY finance_settings_select ON public.finance_settings
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_settings_insert ON public.finance_settings;
CREATE POLICY finance_settings_insert ON public.finance_settings
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_settings_update ON public.finance_settings;
CREATE POLICY finance_settings_update ON public.finance_settings
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 8. finance_push_subscriptions (one row per device subscription)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_push_subscriptions (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE DEFAULT auth.uid(),
  endpoint    TEXT NOT NULL,
  p256dh      TEXT NOT NULL,
  auth        TEXT NOT NULL,
  user_agent  TEXT NOT NULL DEFAULT '' CHECK (char_length(user_agent) <= 300),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS finance_push_subscriptions_sync_idx
  ON public.finance_push_subscriptions (user_id, updated_at);

DROP TRIGGER IF EXISTS finance_push_subscriptions_touch_updated_at ON public.finance_push_subscriptions;
CREATE TRIGGER finance_push_subscriptions_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_push_subscriptions
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_push_subscriptions_select ON public.finance_push_subscriptions;
CREATE POLICY finance_push_subscriptions_select ON public.finance_push_subscriptions
  FOR SELECT USING ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_push_subscriptions_insert ON public.finance_push_subscriptions;
CREATE POLICY finance_push_subscriptions_insert ON public.finance_push_subscriptions
  FOR INSERT WITH CHECK ((select auth.uid()) = user_id);

DROP POLICY IF EXISTS finance_push_subscriptions_update ON public.finance_push_subscriptions;
CREATE POLICY finance_push_subscriptions_update ON public.finance_push_subscriptions
  FOR UPDATE USING ((select auth.uid()) = user_id) WITH CHECK ((select auth.uid()) = user_id);

-- ----------------------------------------------------------------------------
-- 9. finance_notification_log (Edge Function dedupe log; client SELECT only)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.finance_notification_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('daily_reminder', 'monthly_summary')),
  dedupe_key  TEXT NOT NULL,
  channel     TEXT NOT NULL DEFAULT 'push' CHECK (channel IN ('push', 'in_app')),
  status      TEXT NOT NULL DEFAULT 'sent'
              CHECK (status IN ('sent', 'partial', 'failed', 'no_subscription')),
  sent_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  UNIQUE (user_id, kind, dedupe_key, channel)
);

CREATE INDEX IF NOT EXISTS finance_notification_log_user_idx
  ON public.finance_notification_log (user_id, kind, sent_at DESC);

DROP TRIGGER IF EXISTS finance_notification_log_touch_updated_at ON public.finance_notification_log;
CREATE TRIGGER finance_notification_log_touch_updated_at
  BEFORE INSERT OR UPDATE ON public.finance_notification_log
  FOR EACH ROW EXECUTE FUNCTION public.finance_touch_updated_at();

ALTER TABLE public.finance_notification_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS finance_notification_log_select ON public.finance_notification_log;
CREATE POLICY finance_notification_log_select ON public.finance_notification_log
  FOR SELECT USING ((select auth.uid()) = user_id);
