-- Every pull of the money owed by customers, and when it was made.
--
-- The money owed is a balance, not a monthly flow: a bill unpaid in November
-- is still unpaid in December, so the finance pages show where things stand
-- now rather than the figure for one calendar month.
--
-- The invoice rows themselves live in finance_receivables, which each pull
-- replaces for the month it was pulled in. That alone cannot say when the
-- picture was last refreshed, and it cannot say "nothing is owed" either —
-- a pull that finds no open invoice leaves no rows behind, and a page that
-- cannot tell "nothing is owed" from "never pulled" shows nothing at all.
--
-- So every pull is written down here, whether it found invoices or not. The
-- newest row says how fresh the picture is and how much it found.
--
-- Service-role only, like the table it sits beside: no client policies.
CREATE TABLE IF NOT EXISTS public.finance_receivable_pulls (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    month TEXT NOT NULL,                       -- 'YYYY-MM', the month the pull was made in
    pulled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    invoice_count INTEGER NOT NULL DEFAULT 0,
    outstanding NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    source TEXT NOT NULL DEFAULT 'petpooja:due_payment_report',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS finance_receivable_pulls_pulled_at_idx
    ON public.finance_receivable_pulls (pulled_at DESC);

ALTER TABLE public.finance_receivable_pulls ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.finance_receivable_pulls IS
  'One row per pull of the money owed by customers. The newest row says how fresh the picture is; service-role only.';

-- The pull that produced the invoices already on record.
--
-- The snapshot table was created before this one, so the pull that wrote it
-- was never written down. Without this row the page would have no pull to
-- read and would show nothing — the very blank this table exists to prevent.
INSERT INTO public.finance_receivable_pulls (month, pulled_at, invoice_count, outstanding, source)
SELECT
    month,
    MAX(synced_at),
    COUNT(*),
    COALESCE(SUM(remaining_amount), 0),
    'petpooja:due_payment_report'
FROM public.finance_receivables
GROUP BY month;
