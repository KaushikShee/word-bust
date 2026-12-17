// Converts Unbounded Black (woff) into three.js typeface JSON for A-Z.
// Run: node scripts/build-font.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import opentype from 'opentype.js';

const src = 'node_modules/@fontsource/unbounded/files/unbounded-latin-900-normal.woff';
const buf = readFileSync(src);
const font = opentype.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const round = (v) => Math.round(v);
const glyphs = {};
for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
  const g = font.charToGlyph(ch);
  const o = [];
  for (const c of g.path.commands) {
    if (c.type === 'M') o.push('m', round(c.x), round(c.y));
    else if (c.type === 'L') o.push('l', round(c.x), round(c.y));
    else if (c.type === 'Q') o.push('q', round(c.x), round(c.y), round(c.x1), round(c.y1));
    else if (c.type === 'C') o.push('b', round(c.x), round(c.y), round(c.x1), round(c.y1), round(c.x2), round(c.y2));
  }
  const bb = g.getBoundingBox();
  glyphs[ch] = { ha: round(g.advanceWidth), x_min: round(bb.x1), x_max: round(bb.x2), o: o.join(' ') };
}
const out = {
  glyphs,
  familyName: 'Unbounded',
  ascender: font.ascender,
  descender: font.descender,
  underlinePosition: font.tables.post.underlinePosition,
  underlineThickness: font.tables.post.underlineThickness,
  boundingBox: { xMin: font.tables.head.xMin, yMin: font.tables.head.yMin, xMax: font.tables.head.xMax, yMax: font.tables.head.yMax },
  resolution: font.unitsPerEm,
  original_font_information: { license: 'SIL Open Font License 1.1', source: 'Unbounded by NaN, via @fontsource/unbounded' },
};
writeFileSync('src/assets/unbounded-black.typeface.json', JSON.stringify(out));
console.log('glyphs', Object.keys(glyphs).length, 'unitsPerEm', font.unitsPerEm, 'bytes', JSON.stringify(out).length);
