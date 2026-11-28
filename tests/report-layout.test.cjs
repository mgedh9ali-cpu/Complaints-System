'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const ExcelJS = require('exceljs');
const { buildModel, encodeReport } = require('../modules/reports/custom');
const { createReportsService } = require('../modules/reports/service');

function fixture() {
  return createReportsService({
    complaintsService: { readState: () => ({ state:{complaints:[
      {id:'SY-2026-2',created:'2026-11-28T22:05:00Z',status:'closed',summary:'موضوع طويل '.repeat(14),name:'أحمد إبراهيم',phone:'0912345678'},
      {id:'SY-2026-9',created:'2026-11-28T22:10:00Z',status:'new',summary:'تفاصيل أولية\nتفاصيل متابعة',category:'خدمات'},
      {id:'SY-2026-1',status:'new',summary:'سجل قديم'}
    ]}}) }
  });
}

test('report ordering is chronological by default, sortable and shared across exports', async () => {
  const service = fixture();
  const m = buildModel(service, {columns:'id,summary,created'});
  assert.deepEqual(m.rows.map(r=>r[0]), ['SY-2026-9','SY-2026-2','SY-2026-1']);
  assert.equal(m.rows[0][2], '2026-11-29 01:10');
  const byId = buildModel(service, {sort:'id',direction:'asc',columns:'id'});
  assert.deepEqual(byId.rows.flat(), ['SY-2026-1','SY-2026-2','SY-2026-9']);
  const csv = service.buildCsv().buffer.toString('utf8');
  assert.ok(csv.indexOf('SY-2026-9') < csv.indexOf('SY-2026-2'));
  const pdf = await service.buildRegistryPdf('مالك');
  assert.equal(pdf.buffer.toString('ascii',0,5), '%PDF-');
  assert.equal(pdf.count,3);
});

test('custom Excel has a fixed RTL header, readable long rows, and larger topic columns', async () => {
  const model = buildModel(fixture(), { title:'تقرير تجريبي', columns:'id,summary,phone' });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await encodeReport(model,'xlsx'));
  const sheet = book.getWorksheet('السجلات');
  assert.equal(sheet.getCell('A1').value, 'تقرير تجريبي');
  assert.equal(sheet.getCell('B3').value, 'الموضوع');
  assert.equal(sheet.views[0].rightToLeft, true);
  assert.equal(sheet.views[0].ySplit, 3);
  assert.ok(sheet.autoFilter);
  assert.ok(sheet.getColumn(2).width > sheet.getColumn(1).width);
  assert.ok(sheet.getRow(5).height > sheet.getRow(3).height);
  assert.equal(sheet.getCell('C5').value,'0912345678');
  const svg = (await encodeReport(model,'svg')).toString();
  assert.match(svg,/direction="rtl"/);
  assert.match(svg,/إجمالي السجلات 3/);
});

test('a wide report keeps table columns and paginates long Arabic PDF content', async () => {
  const service = fixture();
  const model = buildModel(service, {columns:'id,recordType,created,firstContactDate,province,entity,category,status,priority,summary,name,phone,due'});
  model.rows[0][9] = 'عنوان تجريبي طويل قابل للالتفاف في عمود التقرير '.repeat(180);
  const pdf = await encodeReport(model,'pdf');
  assert.ok((pdf.toString('latin1').match(/\/Type \/Page\b/g)||[]).length > 2);
});
