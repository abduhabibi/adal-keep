// Excel without a library (2026-12-03): what writeXlsx makes, readXlsx reads back (Amharic, Arabic, numbers,
// empty cells, several sheets); a real Excel-style file with shared strings; CSV with quotes and semicolons.
import test from 'node:test'
import assert from 'node:assert/strict'
import zlib from 'zlib'
const X = await import('../src/services/xlsx.js')

test('written and read back, text and numbers, any script', () => {
  const rows = [['Name', 'Passport', 'Amount'], ['አሚና አሊ', 'EP0012', 1200.5], ['أمينة', '', 7], ['Q & <A> "x"', 'EP2', 0]]
  const buf = X.writeXlsx([{ name: 'Girls', rows }, { name: 'More', rows: [['x']] }])
  assert.equal(buf.subarray(0, 2).toString(), 'PK')
  assert.deepEqual(X.readXlsx(buf), rows.map(r => r.map(String)))
  assert.deepEqual(X.readTable(buf)[1], ['አሚና አሊ', 'EP0012', '1200.5'])
})

test('a file as Excel itself saves it: shared strings, cells skipped', () => {
  // a tiny hand-made zip of the parts that matter
  const files = {
    'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><r><t>Ali</t></r><r><t>ya</t></r></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>3</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c></row></sheetData></worksheet>',
  }
  const parts = [], central = []; let off = 0
  for (const [n, t] of Object.entries(files)) {
    const d = zlib.deflateRawSync(Buffer.from(t)), nm = Buffer.from(n), h = Buffer.alloc(30), c = Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(8, 8); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(nm.length, 26)
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42)
    parts.push(h, nm, d); central.push(c, nm); off += 30 + nm.length + d.length
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22)
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16)
  assert.deepEqual(X.readXlsx(Buffer.concat([...parts, cd, e])), [['Name', '', '3'], ['Aliya']])
})

test('CSV: quotes, commas inside, semicolons, a BOM, empty lines', () => {
  assert.deepEqual(X.readCsv('﻿Name,Note\r\n"Ali, A","say ""hi"""\n\nBeti,x\n'), [['Name', 'Note'], ['Ali, A', 'say "hi"'], ['Beti', 'x']])
  assert.deepEqual(X.readCsv('a;b\n1;2'), [['a', 'b'], ['1', '2']])
  assert.throws(() => X.readXlsx(Buffer.from('PKnot really')), /Excel/)
})
