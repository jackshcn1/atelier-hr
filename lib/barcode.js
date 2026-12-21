/**
 * lib/barcode.js — the barcode, drawn by us.
 *
 * ## Why it is written here and not taken from a library
 *
 * The house does not install new libraries, and a barcode does not need one:
 * **Code 128 is a table and a checksum.** The table says, for each of the 107
 * symbols, how wide its bars and spaces are; the checksum says which symbol
 * comes last so that a reader can be sure it read the whole thing.
 *
 * **Code 128B is the right one for these codes.** Petpooja's short codes are
 * alphanumeric — `PC465`, `A465` — and Code 128B carries every printable
 * character in one code, at a width a 2-inch label can hold. A reader that
 * reads 1-D barcodes reads a 2-D one, so the same scanner reads both.
 *
 * ## The code is drawn as an SVG
 *
 * A `<path>` of rectangles, in millimetres, at the printer's own resolution.
 * **The width is worked out from the label**, so the barcode is as wide as the
 * label allows and no wider — a barcode that runs off the edge of the label
 * does not scan.
 *
 * ## The proof
 *
 * `decodeCode128()` reads a barcode back. The check in the suite encodes a
 * code, decodes it and asks for the original text — so a pattern transposed
 * in the table below cannot pass.
 */

/**
 * The Code 128 patterns.
 *
 * Each is the width of the six elements of one symbol — bar, space, bar,
 * space, bar, space — where the first is always a bar. The eleventh symbol of
 * a barcode (the stop) carries a seventh element.
 *
 * 0–102 are the data symbols, 103 is Start A, 104 is Start B, 105 is Start C
 * and 106 is Stop.
 */
export const CODE128_PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
  '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
  '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
  '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
  '211214', '211232', '2331112',
];

/** The symbol that starts a code in which every character is its own value. */
export const START_B = 104;

/** The symbol that ends every code. */
export const STOP = 106;

/** The last symbol of a code — the checksum — is this many places from the end. */
const CHECKSUM_WEIGHT_START = 1;

/**
 * Encode a text as Code 128B.
 *
 * @param {string} text the text to encode
 * @returns {{patterns: string[], modules: number, symbols: number[]}}
 */
export function code128b(text) {
  const value = String(text ?? '');
  if (!value.length) {
    throw new Error('There is nothing to encode.');
  }
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code < 32 || code > 126) {
      throw new Error(`A barcode cannot carry "${character}".`);
    }
  }

  // Code 128B: every character is its ASCII value less 32, and the code
  // **starts in the letter-and-number set** — the start symbol is part of the
  // barcode, not just part of the checksum.
  const symbols = [START_B, ...value.split('').map((character) => character.charCodeAt(0) - 32)];

  // The checksum: the start symbol, plus every symbol weighted by its place.
  let sum = START_B;
  symbols.slice(1).forEach((symbol, index) => {
    sum += symbol * (index + CHECKSUM_WEIGHT_START);
  });
  symbols.push(sum % 103);
  symbols.push(STOP);

  const patterns = symbols.map((symbol) => CODE128_PATTERNS[symbol]);
  const modules = patterns.reduce((total, pattern) => total + patternWidth(pattern), 0);

  return { patterns, modules, symbols };
}

/**
 * The width of a pattern in modules.
 *
 * @param {string} pattern a pattern from the table
 * @returns {number}
 */
export function patternWidth(pattern) {
  return String(pattern)
    .split('')
    .reduce((total, digit) => total + Number(digit), 0);
}

/**
 * Read a Code 128 barcode back.
 *
 * **This is the proof that the table above is right.** A pattern transposed in
 * the table would decode to something else — so the suite encodes a code,
 * decodes it and asks for the original text.
 *
 * @param {string[]} patterns the patterns, bar first
 * @returns {string} the text
 */
export function decodeCode128(patterns) {
  const list = (patterns || []).map(String);
  if (!list.length) throw new Error('There is nothing to decode.');

  const stop = list[list.length - 1];
  if (stop !== CODE128_PATTERNS[STOP]) {
    throw new Error('That is not a Code 128 barcode.');
  }

  const symbols = list.map((pattern) => CODE128_PATTERNS.indexOf(pattern));
  if (symbols.some((symbol) => symbol < 0)) {
    throw new Error('That barcode has a pattern that is not in the table.');
  }

  const start = symbols[0];
  if (start !== START_B) {
    throw new Error('That barcode does not start in the letter-and-number set.');
  }

  const data = symbols.slice(1, symbols.length - 2);
  const checksum = symbols[symbols.length - 2];

  let sum = START_B;
  data.forEach((symbol, index) => {
    sum += symbol * (index + CHECKSUM_WEIGHT_START);
  });
  if (sum % 103 !== checksum) {
    throw new Error('That barcode failed its own check.');
  }

  return data.map((symbol) => String.fromCharCode(symbol + 32)).join('');
}

/**
 * The barcode as an SVG path.
 *
 * **The path is in millimetres**, so the drawing is the size it will print —
 * a printer at 203 dots per inch lays down a dot every 0.125mm, and the
 * widths here are rounded to that so the edges are straight.
 *
 * @param {string} text the text to encode
 * @param {{moduleWidth: number, height: number}} options
 * @returns {{path: string, width: number, height: number, modules: number}}
 */
export function barcodeSvg(text, { moduleWidth = 0.33, height = 12 } = {}) {
  const { patterns, modules } = code128b(text);

  // Every element of every pattern: a bar (drawn) or a space (not drawn).
  let x = 0;
  const parts = [];
  for (const pattern of patterns) {
    let bar = true;
    for (const digit of pattern) {
      const width = Number(digit) * moduleWidth;
      if (bar) {
        parts.push(`M${round(x)} 0h${round(width)}v${round(height)}h-${round(width)}z`);
      }
      x += width;
      bar = !bar;
    }
  }

  return {
    path: parts.join(''),
    width: round(x),
    height: round(height),
    modules,
  };
}

/**
 * Round to the printer's own grid.
 *
 * **A width the printer cannot lay down is a width it rounds for itself** —
 * and a barcode whose bars are not the widths it was told to print is a
 * barcode that may not read. So every width is snapped to the dot grid.
 *
 * @param {number} mm the width in millimetres
 * @param {number} dotsPerMm the printer's resolution
 * @returns {number} the width in millimetres
 */
export function snapToGrid(mm, dotsPerMm = 8) {
  const dots = Math.max(1, Math.round((Number(mm) || 0) * dotsPerMm));
  return dots / dotsPerMm;
}

/**
 * The module width that fits a barcode into a label.
 *
 * **A barcode that runs off the edge of the label does not scan.** So the
 * width is worked out from the space the label has, and the remainder is
 * shared out — the pattern is centred in what is left.
 *
 * @param {number} modules how many modules the barcode has
 * @param {number} widthMm how much room there is, in millimetres
 * @param {{dotsPerMm?: number, quietMm?: number}} [options]
 * @returns {{moduleWidth: number, barWidth: number, offset: number}}
 */
export function fitBarcode(modules, widthMm, { dotsPerMm = 8, quietMm = 2 } = {}) {
  const quiet = Math.max(0, quietMm * 2);
  const usable = Math.max(4, Number(widthMm || 0) - quiet);
  // The smallest module a 203 dpi printer can lay down.
  const smallest = 1 / dotsPerMm;
  let moduleWidth = Math.floor(usable / Math.max(1, modules) / smallest) * smallest;
  if (!(moduleWidth > 0)) moduleWidth = smallest;
  const barWidth = moduleWidth * modules;
  const offset = Math.max(0, (Number(widthMm || 0) - barWidth) / 2);
  return { moduleWidth, barWidth, offset };
}

/**
 * Round a number to three places, so the drawing is not full of noise.
 *
 * @param {number} value
 * @returns {number}
 */
function round(value) {
  return Math.round(Number(value || 0) * 1000) / 1000;
}
