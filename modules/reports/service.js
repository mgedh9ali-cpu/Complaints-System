'use strict';

const crypto = require('node:crypto');
const {complaintDocument}=require('../../lib/complaint-document');
const {dayBoundary,dayKey}=require('../../lib/work-time');

const CSV_HEADERS = [
  'id', 'name', 'phone', 'province', 'entity', 'category',
  'priority', 'status', 'summary', 'created', 'updated', 'due', 'firstContactDate'
];

const STATUS_LABELS = Object.freeze({
  draft: 'غير مكتملة',
  new: 'جديدة',
  in_progress: 'قيد المعالجة',
  suspended: 'معلّقة',
  closed: 'مغلقة',
  cancelled: 'ملغاة'
});

function recordTypeOf(record){
  if(['complaint','inquiry','contact'].includes(record?.recordType))return record.recordType;
  const labels=[record?.category,record?.nature].map(value=>String(value||'').replace(/[\u064B-\u065F\u0640]/g,'').replace(/[أإآ]/g,'ا').trim());
  if(labels.some(value=>value.includes('استفسار')))return 'inquiry';
  return labels.some(value=>/^تواصل(?:\s|$)/.test(value))?'contact':'complaint';
}
function reportDisplayStatus(status){return ['awaiting_reply','awaiting_approval'].includes(status)?'in_progress':status;}

function escapeCsv(value) {
  let s = value == null ? '' : String(value);
  if (/^[\s\u0000-\u001f]*[=+\-@]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function parseDayBound(value,endOfDay){return dayBoundary(value,endOfDay);}

function createReportsService({ complaintsService }) {
  function listComplaints(includeArchived = false) {
    const { state } = complaintsService.readState();
    return Array.isArray(state.complaints) ? state.complaints.filter(c => includeArchived || !c.archivedAt) : [];
  }

  function findComplaint(id) {
    const complaints = listComplaints();
    return complaints.find((c) => c && c.id === id) || null;
  }

  function applyFilters(complaints, filters = {}) {
    let rows = complaints.slice();
    if (filters.recordType) rows = rows.filter(c => c && recordTypeOf(c) === filters.recordType);
    if (Array.isArray(filters.ids)) { const selected = new Set(filters.ids); rows = rows.filter(c => selected.has(c.id)); }
    if (filters.status) {
      const allowed = String(filters.status)
        .split(',')
        .map((s) => reportDisplayStatus(s.trim()))
        .filter(Boolean);
      if (allowed.length) {
        rows = rows.filter((c) => c && allowed.includes(reportDisplayStatus(c.status)));
      }
    }
    if (filters.province) {
      const p = String(filters.province).trim();
      rows = rows.filter((c) => c && c.province === p);
    }
    for (const key of ['category', 'priority']) {
      if (filters[key]) rows = rows.filter(c => c && c[key] === String(filters[key]).trim());
    }
    const fromMs = parseDayBound(filters.from, false);
    const toMs = parseDayBound(filters.to, true);
    if (fromMs != null || toMs != null) {
      rows = rows.filter((c) => {
        if (!c || !c.created) return false;
        const createdMs = Date.parse(c.created);
        if (!Number.isFinite(createdMs)) return false;
        if (fromMs != null && createdMs < fromMs) return false;
        if (toMs != null && createdMs > toMs) return false;
        return true;
      });
    }
    return rows;
  }

  function buildSummaryReport(filters = {}, generatedBy) {
    const complaints = applyFilters(listComplaints(filters.includeArchived === true), filters);
    const byStatus = new Map();
    const byProvince = new Map();
    const byCategory = new Map();
    for (const c of complaints) {
      const st = reportDisplayStatus(c.status) || 'unknown';
      byStatus.set(st, (byStatus.get(st) || 0) + 1);
      const pr = c.province || '—';
      byProvince.set(pr, (byProvince.get(pr) || 0) + 1);
      const cat = c.category || '—';
      byCategory.set(cat, (byCategory.get(cat) || 0) + 1);
    }
    const slaApproved = complaintsService.readState().state.settings?.slaApproved === true;
    const now = Date.now();
    const late = slaApproved ? complaints.filter(c => !['draft', 'closed', 'cancelled'].includes(c.status) && Number.isFinite(Date.parse(c.due)) && Date.parse(c.due) < now).length : 0;
    return {
      reportNumber: 'RPT-' + dayKey(new Date()) + '-' + crypto.randomUUID(),
      generatedAt: new Date().toISOString(),
      generatedBy: generatedBy || 'system',
      filters,
      totals: {
        all: complaints.length,
        byStatus: Object.fromEntries(byStatus),
        byProvince: Object.fromEntries(byProvince),
        byCategory: Object.fromEntries(byCategory),
        late
      },
      complaints: complaints.map((c) => ({
        id: c.id,
        name: c.name,
        status: reportDisplayStatus(c.status),
        province: c.province,
        category: c.category,
        created: c.created
      }))
    };
  }

  function orderedExportRows(filters) {
    const compareDate = value => Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity;
    return applyFilters(listComplaints(filters.includeArchived === true), filters).sort((a, b) =>
      (compareDate(b.created) - compareDate(a.created)) || String(a.id || '').localeCompare(String(b.id || ''), 'ar', { numeric:true }));
  }

  function buildCsv(filters = {}) {
    const complaints = orderedExportRows(filters);
    const lines = [CSV_HEADERS.join(',')];
    for (const c of complaints) {
      lines.push(CSV_HEADERS.map((h) => escapeCsv(h==='status'?reportDisplayStatus(c.status):c[h])).join(','));
    }
    return {
      buffer: Buffer.from('\uFEFF' + lines.join('\n'), 'utf8'),
      filename: 'complaints-export-' + new Date().toISOString().slice(0, 10) + '.csv',
      count: complaints.length,
      filters
    };
  }

  async function buildXlsx(generatedBy, filters = {}) {
    const complaints = orderedExportRows(filters);
    const { buildComplaintsWorkbook } = require('../../lib/excel-export');
    const buffer = await buildComplaintsWorkbook(complaints, {
      title: 'تقرير الشكاوى والاستفسارات',
      slaApproved: complaintsService.readState().state.settings?.slaApproved === true,
      generatedBy: generatedBy || 'system',
      from: filters.from || '',
      to: filters.to || '',
      status: filters.status || '',
      province: filters.province || ''
    });
    return {
      buffer,
      filename: 'تقرير-الشكاوى-' + new Date().toISOString().slice(0, 10) + '.xlsx',
      count: complaints.length,
      filters
    };
  }

  async function buildRegistryPdf(generatedBy, filters = {}) {
    const complaints = orderedExportRows(filters);
    const { buildSimplePdf } = require('../../lib/simple-pdf');
    const columns = [
      { label:'رقم السجل', width:18 }, { label:'الموضوع', width:42 },
      { label:'الحالة', width:16 }, { label:'بيانات التواصل', width:25 },
      { label:'المحافظة والتصنيف', width:24 }, { label:'أول تواصل', width:16 }
    ];
    const rows = complaints.map(c => [
      c.id,c.summary || '—',STATUS_LABELS[reportDisplayStatus(c.status)] || c.status || '—',
      [c.name,c.phone].filter(Boolean).join('\n') || '—',
      [c.province,c.category].filter(Boolean).join('\n') || '—',c.firstContactDate || '—'
    ]);
    const lines = ['إجمالي السجلات '+complaints.length+' · تاريخ التصدير '+dayKey(new Date()),
      'أُنشئ بواسطة '+(generatedBy||'system')];
    return { buffer: await buildSimplePdf({title:'سجل الشكاوى والاستفسارات',lines,tables:[{columns,rows}]}),
      filename: 'complaints-registry-' + dayKey(new Date()) + '.pdf', count: complaints.length };
  }

  async function buildSingleXlsx(id, generatedBy) {
    const complaint = findComplaint(id);
    if (!complaint) return null;
    const { buildSingleComplaintWorkbook } = require('../../lib/excel-export');
    const buffer = await buildSingleComplaintWorkbook(complaint, {
      generatedBy: generatedBy || 'system'
    });
    return {
      buffer,
      filename: 'شكوى-' + id + '.xlsx',
      complaint
    };
  }

  function integrityFor(complaint) {
    return crypto
      .createHash('sha256')
      .update(JSON.stringify(complaint))
      .digest('hex');
  }

  async function buildSinglePdf(id, generatedBy, options = {}) {
    const complaint = findComplaint(id);
    if (!complaint) return null;
    const kind = options.kind === 'receipt' ? 'receipt' : 'report';
    const hash = integrityFor(complaint);
    const lines = kind === 'receipt'
      ? [
          'إيصال استلام شكوى',
          'الرقم المرجعي: ' + (complaint.id || ''),
          'اسم المشتكي: ' + (complaint.name || '—'),
          'الهاتف: ' + (complaint.phone || '—'),
          'المحافظة: ' + (complaint.province || '—'),
          'التصنيف: ' + (complaint.category || '—'),
          'الموضوع: ' + (complaint.summary || ''),
          'تاريخ أول تواصل: ' + (complaint.firstContactDate || 'غير مسجل'),
          'تاريخ التسجيل: ' + (complaint.created || ''),
          'الحالة: ' + (STATUS_LABELS[reportDisplayStatus(complaint.status)] || complaint.status || ''),
          'مُصدر بواسطة: ' + (generatedBy || 'system')
        ]
      : complaintDocument(complaint, generatedBy).paragraphs;
    const { buildSimplePdf } = require('../../lib/simple-pdf');
    const buffer = await buildSimplePdf({
      title: kind === 'receipt' ? 'إيصال استلام · ' + (complaint.id || '') : 'شكوى ' + (complaint.id || ''),
      lines,
      integrityHash: hash
    });
    return {
      buffer,
      filename: (kind === 'receipt' ? 'ايصال-' : 'شكوى-') + id + '.pdf',
      integrityHash: hash
    };
  }

  async function buildSingleDocx(id, generatedBy) {
    const complaint = findComplaint(id);
    if (!complaint) return null;
    const integrityHash = integrityFor(complaint);
    const { buildWordDocument } = require('../../lib/word-export');
    const buffer = await buildWordDocument({ ...complaintDocument(complaint, generatedBy), integrityHash });
    return { buffer, filename: 'شكوى-' + id + '.docx', integrityHash };
  }

  return {
    buildSingleDocx,
    buildRegistryPdf,
    listComplaints,
    findComplaint,
    applyFilters,
    buildSummaryReport,
    buildCsv,
    buildXlsx,
    buildSingleXlsx,
    buildSinglePdf,
    STATUS_LABELS
  };
}

module.exports = { createReportsService, STATUS_LABELS, recordTypeOf };
