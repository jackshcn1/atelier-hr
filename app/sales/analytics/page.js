import { redirect } from 'next/navigation';

// The Sales Analytics page is now the Trading page.
//
// The module was rebuilt on the real books, and "Sales Analytics" was the
// name of the page that showed made-up figures — a day's takings of
// ₹2,84,500 and a table of "Item-A" and "Item-B". This path stays so that a
// link from an old bookmark still lands somewhere useful. It goes straight on.
export default function OldSalesAnalyticsPage() {
  redirect('/sales/trading');
}
