// Where the invoices live.
//
// The file is stored in the restaurant's own Google Drive folder, and the bill
// keeps the link to it.
//
// **The upload is made as the restaurant's own Google account, not as the
// service account.** Google gives a service account no Drive storage of its
// own, so a file it creates is refused with "Service Accounts do not have
// storage quota" — sharing the folder does not help, because the file would
// still be owned by the account. The account connects once through Google's
// own sign-in (Settings → Google Drive), and the upload is then made as it.
// See `lib/googleUserDrive.js`.
//
// The service account still reads and writes the **sheets** — that is the
// nightly pull, and it works perfectly well.
//
// ## Which folder this is
//
// `INVOICE_FOLDER_ID` is the **accountant's** folder — it is called
// "Invoice Attachment (if available) (Variable Cost) (File responses)", and
// it is where the Google Form writes the bills in. It is not a general
// folder for the site: **a photograph of a repaired chiller does not belong
// among the invoices.** The job photographs go in a folder of their own,
// made in the connected account's Drive (see `JOB_PHOTO_FOLDER_NAME` in
// `lib/googleUserDrive.js`).

export const INVOICE_FOLDER_ID =
  process.env.INVOICE_FOLDER_ID ||
  '1wdy9KDy9QQmJMrzMNNkUR1Aykgle-WP-RFWoLqRtLmpFRrWrUNtASFokCmNtK9sXtaUyRo3I';

/**
 * A file's link.
 *
 * The `anyone with the link` form, so the person who owns the folder can open
 * it from the bill.
 */
export function driveFileLink(fileId) {
  return `https://drive.google.com/file/d/${fileId}/view`;
}
