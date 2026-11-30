// lib/assetFiles.js — the files that belong to an asset.
//
// **Pure**, so the page and the routes can both use it, and it can be read
// without a database or a Google account.
//
// Two files belong to an asset: a photograph of the thing itself, and the
// invoice it was bought on. Both live in the restaurant's own Google Drive,
// in folders of their own, and the asset keeps the link.

/** The column each kind of file is kept in. */
export const ASSET_FILE_COLUMN = {
  photo: 'photo_url',
  invoice: 'invoice_url',
};

/**
 * A safe file name — the one the file is given in Drive.
 *
 * The name the person gave the file is kept, because "the invoice for the
 * chiller" is more use than "file", but everything that could trouble Drive
 * or a browser is taken out.
 *
 * @param {string} name
 * @param {string} extension
 * @param {string} [fallback]
 * @returns {string}
 */
export function safeFileName(name, extension, fallback = 'file') {
  const base = String(name || '')
    .replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    // Leading dots are stripped, so a name can never be a hidden file or a
    // path pretending to be something else.
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 60);
  return `${base || fallback}.${extension}`;
}

/**
 * The name the file is given in Drive: after the assets it belongs to.
 *
 * One photograph of a model covers twelve chairs bought together, so the
 * folder reads as "KICH00001-KICH00012-chair.jpg" rather than one name
 * pretending the others do not exist.
 *
 * @param {string[]} numbers the assets the file belongs to
 * @param {string} safeName the name, already made safe
 * @returns {string}
 */
export function assetFileName(numbers, safeName) {
  const list = numbers || [];
  const first = list[0] || 'ASSET';
  const last = list[list.length - 1] || first;
  const span = list.length > 1 ? `${first}-${last}` : first;
  return `${span}-${safeName}`;
}
