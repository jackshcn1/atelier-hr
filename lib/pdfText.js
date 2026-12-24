import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/**
 * A small reader for the PDF Petpooja sends with a bill's batch details.
 *
 * The file is a wkhtmltopdf print: a Type0 font with a ToUnicode map, and
 * the text written as hex glyph ids. So the reading is:
 *
 *   1. the page's /Font resources, to know which font is which
 *   2. each font's ToUnicode map, to know what each glyph means
 *   3. the content stream, for the glyph ids and where they sit on the page
 */

export function readPdfText(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const latin = buf.toString('latin1');

  const objects = {};
  for (const m of latin.matchAll(/(?:^|[\s>])(\d+)\s+(\d+)\s+obj\b/g)) {
    objects[Number(m[1])] = m.index;
  }

  const dictOf = (num) => {
    const start = objects[num];
    if (start === undefined) return '';
    const end = latin.indexOf('endobj', start);
    return latin.slice(start, end === -1 ? start + 600 : end);
  };

  const streamOf = (num) => {
    const start = objects[num];
    if (start === undefined) return null;
    const s = latin.indexOf('stream', start);
    if (s < 0) return null;
    let a = s + 6;
    if (buf[a] === 13) a += 1;
    if (buf[a] === 10) a += 1;
    const e = latin.indexOf('endstream', a);
    const raw = buf.slice(a, e === -1 ? a : e);
    try {
      return zlib.inflateSync(raw).toString('latin1');
    } catch {
      return raw.toString('latin1');
    }
  };

  /** The glyph → character map of a font's ToUnicode CMap. */
  const cmapOf = (fontNum) => {
    const dict = dictOf(fontNum);
    const ref = (/ToUnicode\s+(\d+)\s+0\s+R/.exec(dict) || [])[1];
    if (!ref) return null;
    const cmap = streamOf(Number(ref));
    if (!cmap) return null;
    const map = new Map();

    for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
      for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        map.set(parseInt(pair[1], 16), hexToString(pair[2]));
      }
    }
    for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
      for (const row of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(?:<([0-9A-Fa-f]+)>|\[([\s\S]*?)\])/g)) {
        const lo = parseInt(row[1], 16);
        const hi = parseInt(row[2], 16);
        if (row[3]) {
          const base = parseInt(row[3], 16);
          for (let g = lo; g <= hi && g - lo < 65536; g += 1) {
            map.set(g, String.fromCodePoint(base + (g - lo)));
          }
        } else if (row[4]) {
          const items = [...row[4].matchAll(/<([0-9A-Fa-f]+)>/g)].map((m) => hexToString(m[1]));
          items.forEach((text, i) => map.set(lo + i, text));
        }
      }
    }
    return map;
  };

  /** The page's fonts: /F6 → the font object it names. */
  const fonts = {};
  for (const m of latin.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
    for (const f of m[1].matchAll(/\/(\w+)\s+(\d+)\s+0\s+R/g)) {
      fonts[f[1]] = Number(f[2]);
    }
  }

  const cmaps = {};
  for (const [name, num] of Object.entries(fonts)) {
    const map = cmapOf(num);
    if (map) cmaps[name] = map;
  }

  // The content stream of the first page.
  const contents = [];
  for (const m of latin.matchAll(/(\d+)\s+0\s+obj\s*<<([^>]*?)>>\s*stream\r?\n/g)) {
    const dict = m[2] || '';
    if (!/Filter|Length/.test(dict) && !/stream/.test(dict)) continue;
  }
  for (const num of Object.keys(objects)) {
    const s = streamOf(Number(num));
    if (s && /\bTj\b|\bTJ\b/.test(s)) contents.push({ num: Number(num), text: s });
  }

  const lines = [];
  for (const content of contents) {
    // **Each `BT … ET` block is one run of text on the page.** The runs are
    // positioned with `Td`, so the words of a line are one block and the
    // lines come out in the order they were written.
    for (const block of content.text.matchAll(/BT([\s\S]*?)ET/g)) {
      let font = null;
      let out = '';
      for (const m of block[1].matchAll(/\/(\w+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f]+)>\s*Tj|\(((?:[^()\\]|\\.)*)\)\s*Tj/g)) {
        if (m[1]) {
          font = m[1];
          continue;
        }
        const hex = m[2];
        const literal = m[3];
        let glyphs = '';
        if (hex) glyphs = hex;
        else if (literal !== undefined) {
          glyphs = literal
            .replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[c] || c))
            .replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
        }
        const map = cmaps[font];
        for (let i = 0; i < glyphs.length; i += 4) {
          const code = parseInt(glyphs.slice(i, i + 4), 16);
          out += map ? map.get(code) ?? '' : '';
        }
      }
      const text = out.replace(/\s+/g, ' ').trim();
      if (text) lines.push(text);
    }
  }

  return lines.join('\n');
}

function hexToString(hex) {
  let out = '';
  for (let i = 0; i < hex.length; i += 4) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  }
  return out;
}

/**
 * The reader, run on its own for a look at a file.
 *
 * **Only when this file is the one being run.** The block is here so the
 * reader can be tried on a sheet without wiring anything up — but it must not
 * fire when the module is merely imported, because then it would try to read
 * whatever the caller's own arguments happen to be.
 */
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const text = readPdfText(fs.readFileSync(process.argv[2]));
  console.log(text);
}
