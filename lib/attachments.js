/**
 * lib/attachments.js — the rules for a file that comes with an entry.
 *
 * Two features send a file up with their details: the petty cash receipt and
 * the logbook's attachment. **The rules are the same for both**, so they live
 * here rather than being written twice and drifting apart:
 *
 *   what kind of file is allowed   a page or a photograph
 *   how big it may be              ten megabytes
 *   what it is called in Drive     a safe name, never the name the browser gave
 *
 * The file itself goes into Drive; the link and the kind of file are what the
 * row keeps.
 */

/** A receipt is a page or a photograph. Ten megabytes is plenty. */
export const ALLOWED_FILE_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
};

/** The most a file may be. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/**
 * A safe file name — the one the file is given in Drive.
 *
 * @param {string} name — the name the browser gave
 * @param {string} extension — the extension we decided on
 * @param {string} [fallback] — what to call it when there is no usable name
 */
export function safeFileName(name, extension, fallback = 'attachment') {
  const base = String(name || fallback)
    .replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^A-Za-z0-9 _.-]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80) || fallback;
  return `${base}.${extension}`;
}

/**
 * The file, read from the request.
 *
 * **A field that was left empty is not a file** — it is nothing, and nothing
 * is not an error.
 *
 * @param {FormData|null} form
 * @param {string} field — the name of the field on the form
 * @param {string} [label] — what to call the file in the message
 * @returns {{file: {file: File, type: string, extension: string}|null, error: string|null}}
 */
export function fileFrom(form, field = 'file', label = 'file') {
  const file = form?.get?.(field);
  if (!file || typeof file === 'string' || !file.size) return { file: null, error: null };

  const type = String(file.type || '').toLowerCase();
  const extension = ALLOWED_FILE_TYPES[type];
  if (!extension) {
    return { file: null, error: `The ${label} has to be a PDF or a JPEG (or a PNG).` };
  }
  if (file.size > MAX_FILE_BYTES) {
    return { file: null, error: `The ${label} is too large — ten megabytes is the limit.` };
  }
  return { file: { file, type, extension }, error: null };
}
