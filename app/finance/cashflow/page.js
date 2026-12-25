import { redirect } from 'next/navigation';

// The cashflow page is now the cash record: /finance/cash-record.
//
// The old page is here so that a link from an old bookmark still lands
// somewhere useful. It goes straight on.
export default function OldCashflowPage() {
  redirect('/finance/cash-record');
}
