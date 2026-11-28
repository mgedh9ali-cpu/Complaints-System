'use strict';
const path = require('node:path');
const PDFDocument = require('pdfkit');

// Keep Arabic words shaped independently and position them explicitly: PDFKit's
// cached word layout moves trailing spaces to the wrong side of Arabic words.
const hasArabic = value => /[\u0600-\u06ff]/.test(value);
const statusFills = new Map([
  ['مغلقة','#def0e5'],['جديدة','#e2eff7'],['قيد المعالجة','#fff0d6'],['ملغاة','#f6e3e9'],['غير مكتملة','#f5eadb']
]);
function rtlRuns(line) {
  const runs = [];
  for (const word of line.split(/\s+/).filter(Boolean)) {
    if (!hasArabic(word) && runs.length && !hasArabic(runs[runs.length - 1])) runs[runs.length - 1] += ' ' + word;
    else runs.push(word);
  }
  return runs;
}
function wrapParagraph(document, paragraph, width) {
  const lines = []; let line = '';
  for (const word of String(paragraph).split(/\s+/).filter(Boolean)) {
    const candidate = line ? line + ' ' + word : word;
    if (document.widthOfString(candidate) <= width) { line = candidate; continue; }
    if (line) { lines.push(line); line = ''; }
    for (const character of word) {
      if (line && document.widthOfString(line + character) > width) { lines.push(line); line = ''; }
      line += character;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

/**
 * buildSimplePdf(lines, title)
 * or buildSimplePdf({ title, lines, integrityHash })
 */
function buildSimplePdf(linesOrOptions, titleArg) {
  let lines = linesOrOptions;
  let title = titleArg;
  let integrityHash = null;
  let tables = [];
  if (linesOrOptions && typeof linesOrOptions === 'object' && !Array.isArray(linesOrOptions)) {
    title = linesOrOptions.title || titleArg;
    lines = linesOrOptions.lines || [];
    integrityHash = linesOrOptions.integrityHash || null;
    tables = linesOrOptions.tables || [];
  }
  if (!Array.isArray(lines)) lines = [];

  return new Promise((resolve, reject) => {
    const document = new PDFDocument({ size: 'A4', layout: tables.length ? 'landscape' : 'portrait', margin: 44, info: { Title: title || 'تقرير شكوى', Author: 'الاستفسارات والشكاوى' } });
    const chunks = [];
    document.on('data', chunk => chunks.push(chunk));
    document.once('error', reject);
    document.once('end', () => resolve(Buffer.concat(chunks)));
    try {
      document.font(path.join(__dirname, '..', 'assets', 'NotoSansArabic.ttf'));
      const width = document.page.width - 88;
      function writeParagraph(text, size, color) {
        document.fontSize(size).fillColor(color);
        const height = document.currentLineHeight(true) + 4;
        for (const logical of String(text).split(/\r?\n/)) {
          for (const line of wrapParagraph(document, logical, width)) {
            if (document.y + height > document.page.height - 44) document.addPage();
            const y = document.y;
            drawLine(line, 44, y, width);
            document.y = y + height;
          }
        }
        document.y += 5;
      }
      function drawLine(line, left, y, span) {
        if (!line) return;
        if (!hasArabic(line)) {
          document.text(line, left + span - document.widthOfString(line), y, { lineBreak: false });
          return;
        }
        let right = left + span;
        const gap = document.widthOfString(' ');
        for (const run of rtlRuns(line)) {
          const runWidth = document.widthOfString(run);
          document.text(run, right - runWidth, y, { lineBreak: false });
          right -= runWidth + gap;
        }
      }
      function writeTable(table) {
        const weights = table.columns.map(column => column.width || 1);
        const scale = width / weights.reduce((total, weight) => total + weight, 0);
        let right = 44 + width;
        const cells = weights.map(weight => {
          const span = weight * scale;
          right -= span;
          return { left: right, span };
        });
        const lineHeight = 18;
        const lineCap = () => Math.floor((document.page.height - 44 - document.y - 12) / lineHeight);
        const prepare = (value, index) => String(value ?? '').split(/\r?\n/)
          .flatMap(paragraph => wrapParagraph(document, paragraph, cells[index].span - 14));
        function paint(content, offset, count, header, alternate) {
          const y = document.y;
          const height = lineHeight * count + 12;
          const bg = header ? '#1d5244' : alternate ? '#edf5f0' : '#ffffff';
          for (const [index, { left, span }] of cells.entries()) {
            const stateColor = !header && table.columns[index].label==='الحالة' ?
              statusFills.get(content[index][0]) : null;
            document.rect(left, y, span, height).fillAndStroke(stateColor || bg, '#d5e2db');
            document.fillColor(header ? '#ffffff' : '#152c25');
            content[index].slice(offset, offset + count)
              .forEach((line, j) => drawLine(line, left + 7, y + 5 + j * lineHeight, span - 14));
          }
          document.y = y + height;
        }
        document.fontSize(10);
        const headings = table.columns.map((column, index) => prepare(column.label, index));
        const headerLines = Math.max(...headings.map(column => column.length));
        function header(newPage = false) {
          if (newPage) document.addPage();
          if (table.title) writeParagraph(table.title, 12, '#164f42');
          document.fontSize(10);
          paint(headings, 0, headerLines, true, false);
        }
        if (lineCap() < headerLines + 4) document.addPage();
        header();
        for (const [index, row] of table.rows.entries()) {
          document.fontSize(10);
          const content = row.map(prepare);
          const lines = Math.max(1, ...content.map(cell => cell.length));
          let offset = 0;
          if (lines > lineCap() && lineCap() < 5) header(true);
          while (offset < lines) {
            if (lineCap() < 1) header(true);
            const count = Math.min(lines - offset, lineCap());
            paint(content, offset, count, false, index % 2 === 0);
            offset += count;
          }
        }
        document.y += 16;
      }
      writeParagraph(title || 'تقرير شكوى', 17, '#164f42');
      for (const line of lines) {
        if (line?.heading) {
          if (document.y > document.page.height - 110) document.addPage();
          document.y += 7;
          writeParagraph(line.text, 14, '#164f42');
        } else writeParagraph(line?.text ?? line, 11, '#172c26');
      }
      for (const table of tables) writeTable(table);
      if (integrityHash) {
        document.y = Math.max(document.y + 12, document.page.height - 80);
        writeParagraph('رمز النزاهة (SHA-256): ' + integrityHash, 9, '#3D4337');
        writeParagraph('هذا الرمز يثبت مطابقة الورقة للسجل الأصلي في النظام.', 9, '#6B7F67');
      }
      document.end();
    } catch (error) { reject(error); document.destroy(); }
  });
}
module.exports = { buildSimplePdf, escapePdfText: value => String(value || '') };
