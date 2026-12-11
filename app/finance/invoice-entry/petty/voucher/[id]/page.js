import { redirect } from 'next/navigation';

// The one-voucher page is gone.
//
// **The printable voucher is the cheque-sized one** — several to an A4 sheet,
// with the signature lines on it. There was no need for a second kind of
// voucher, and a voucher that can be printed two different ways is a voucher
// that can be printed the wrong way.
//
// This page is here so that a link from an old bookmark still lands
// somewhere useful: it goes to the sheet, with that one voucher on it.
export default function OldVoucherPage({ params }) {
  redirect(`/finance/invoice-entry/petty/vouchers?ids=${params.id}`);
}
