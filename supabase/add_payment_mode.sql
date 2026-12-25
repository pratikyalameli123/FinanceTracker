-- Safe, non-destructive migration for existing finance_transactions table
ALTER TABLE public.finance_transactions
  ADD COLUMN IF NOT EXISTS payment_mode TEXT NOT NULL DEFAULT 'upi';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'finance_transactions_payment_mode_check'
  ) THEN
    ALTER TABLE public.finance_transactions
      ADD CONSTRAINT finance_transactions_payment_mode_check
      CHECK (payment_mode IN ('upi', 'cash', 'card'));
  END IF;
END $$;
