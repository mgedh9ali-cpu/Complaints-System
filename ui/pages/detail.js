const recordTimelineFilters=new Map();
function recordTimelineHtml(c){
 const f=recordTimelineFilters.get(c.id)||{event:'',by:'',from:'',to:''};
 const all=c.timeline||[];
 const options=(key,label)=>'<label>'+label+'<select class="select-field" data-timeline-filter="'+key+'"><option value="">الكل</option>'+[...new Set(all.map(t=>t[key]).filter(Boolean))].map(v=>'<option value="'+esc(v)+'" '+(f[key]===v?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
 const rows=all.filter(t=>{const day=Number.isFinite(Date.parse(t.at))?workDayKey(t.at):'';return (!f.event||t.event===f.event)&&(!f.by||t.by===f.by)&&(!f.from||(day&&day>=f.from))&&(!f.to||(day&&day<=f.to));});
 return '<section class="detail-section" id="complaint-timeline"><h3>سجل الإجراءات</h3><div class="record-filter-grid">'+options('event','الإجراء')+options('by','المستخدم')+['from','to'].map(k=>'<label>'+(k==='from'?'من تاريخ':'إلى تاريخ')+'<input class="field" type="date" data-timeline-filter="'+k+'" value="'+esc(f[k])+'"></label>').join('')+'</div><p class="small-copy">'+rows.length+' من '+all.length+' إجراء</p><div class="timeline">'+(rows.map(t=>'<div class="timeline-item"><strong>'+esc(t.event)+'</strong><p class="detail-prose">'+esc(t.detail||'')+'</p><small>'+esc(t.by||'')+' · '+timeText(t.at)+'</small></div>').join('')||'<p class="detail-empty">لا توجد إجراءات تطابق التصفية.</p>')+'</div></section>';
}
document.addEventListener('change',e=>{
 const key=e.target?.dataset?.timelineFilter;
 if(!['event','by','from','to'].includes(key))return;
 const f=recordTimelineFilters.get(currentId)||{event:'',by:'',from:'',to:''};
 f[key]=e.target.value;recordTimelineFilters.set(currentId,f);render();
});
function recordOverviewHtml(c){
 const last=(c.timeline||[])[0];
 const open=!c.archivedAt&&!['closed','cancelled'].includes(c.status);
 const pending=open?(c.referrals||[]).filter(r=>!r.response&&!r.completedAt).map(r=>r.due):[];
 const due=[...(open?[c.due]:[]),...pending].filter(value=>value&&Number.isFinite(Date.parse(value))).sort((a,b)=>Date.parse(a)-Date.parse(b))[0];
 return '<dl class="record-overview">'+[['الحالة',statusLabel(c.status)],['آخر إجراء',last?.event||'لا توجد إجراءات'],['الموعد القادم',due?dateText(due):'غير محدد'],...(c.status==='closed'?[['تاريخ الإغلاق',timeText(c.closedAt||c.closed||(c.statusHistory||[]).filter(h=>h.to==='closed').at(-1)?.at)]]:[])].map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+esc(v)+'</dd></div>').join('')+'</dl>';
}
/* Record view: one heading, readable data, and a separate processing column. */
function complaintDetailField(label, value, direction = '') {
  return '<div class="detail-field"><dt>' + esc(label) + '</dt><dd' +
    (direction ? ' dir="' + direction + '"' : '') + '>' + esc(value || 'غير مسجل') + '</dd></div>';
}

function complaintDetailPage() {
  const id = currentId;
  ensureManagedSettings();
  const c = db.complaints.find(x => x.id === id);
  if (!c) return heading('السجل غير موجود', 'لا يمكن عرض هذا الرقم المرجعي.', '<button class="btn" data-action="detail-back">عودة للسجل</button>');
  const type = recordTypeOf(c);
  const label = { complaint:'الشكوى', inquiry:'الاستفسار', contact:'التواصل' }[type];
  const action = (name, text, kind = '') => '<button type="button" class="btn btn-sm ' + kind + '" data-action="' + name + '" data-id="' + esc(id) + '">' + text + '</button>';
  const fields = [['نوع السجل', intakeTypes[type]], [type === 'complaint' ? 'اسم المشتكي' : 'اسم المتصل', c.name], ['رقم الهاتف', c.phone, 'ltr'],
    ['قناة الورود', ({phone:'الهاتف',whatsapp:'واتساب',telegram:'تلغرام',other:'أخرى'})[c.source] || c.source],
    ['المحافظة', c.province], ['التصنيف', c.category], ['طبيعة السجل', c.nature], ['الجهة المختصة', c.entity],
    ['تاريخ أول تواصل', c.firstContactDate], ['تاريخ التسجيل', dateText(c.created)]];
  if (['suspended','closed'].includes(c.status)) {
    const reason = (c.statusHistory || []).findLast(entry => entry.to === c.status)?.reason;
    if (reason) fields.push([c.status === 'suspended' ? 'سبب التعليق' : 'سبب الإغلاق', reason]);
  }
  if (Number.isFinite(c.amount)) fields.push(['المبلغ', complaintAmountText(c.amount)]);
  if (type !== 'complaint' && c.relatedToCurrent) {
    const related = { yes:'نعم', no:'لا', unknown:'غير محدد' }[c.relatedToCurrent];
    fields.push(['متعلق بالوضع الحالي', related]);
  }
  const summary = '<section class="detail-section" id="complaint-summary"><h3>بيانات ' + label + '</h3><dl class="record-data-grid">' +
    fields.map(([title, value, dir]) => complaintDetailField(title, value, dir)).join('') + '</dl><div class="record-description"><h4>التفاصيل</h4><p class="detail-prose">' + esc(c.details || 'لم تُضف تفاصيل إضافية.') + '</p></div></section>';
  const notes = '<section class="detail-section" id="complaint-notes"><h3>الملاحظات الداخلية</h3>' +
    ((c.notes || []).map(n => '<div class="record-note"><strong>' + esc(n.by || '') + '</strong><p class="detail-prose">' + esc(n.text) + '</p><small>' + timeText(n.at) + '</small></div>').join('') || '<p class="detail-empty">لا توجد ملاحظات داخلية.</p>') + '</section>';
  return '<article class="complaint-page' + (authenticatedUser?.role === 'reviewer' ? ' readonly' : '') + (authenticatedUser?.role === 'admin' ? ' can-approve' : '') + '" data-complaint-id="' + esc(id) + '">' +
    '<div class="complaint-page-header"><button class="btn" data-action="detail-back">العودة إلى السجل</button><div class="complaint-page-heading"><span class="eyebrow">ملف ' + label + '</span><h1>' + esc(c.summary) + '</h1><p class="record-reference">الرقم المرجعي <strong class="ticket-id" dir="ltr"><bdi>' + esc(id) + '</bdi></strong></p>' +
    '<div class="complaint-page-badges">' + (typeof pillRecordType === 'function' ? pillRecordType(c) : '') + pillStatus(c.status) + pillPriority(c.priority) + slaIndicator(c) + '<span class="age-badge' + (isLate(c) ? ' late' : '') + '">مدة البقاء: ' + ageDays(c) + ' يوم</span></div></div></div>' +
    recordOverviewHtml(c) + (!c.archivedAt && !['closed','cancelled'].includes(c.status) ? '<p class="small-copy"><strong>مؤقّت المراجعة</strong> · <span id="recordReviewTimer">جارٍ تحميل الموعد…</span></p>' : '') + '<div class="complaint-record-actions" aria-label="إجراءات السجل">' + complaintRecordActions(c, false) + action('print-complaint-cover', 'طباعة', 'btn-print') +
    (uiCan('complaints.update') ? (!c.archivedAt&&!['closed','cancelled'].includes(c.status)?action('set-reminder', 'موعد مراجعة وتذكير'):'') + action('add-note', 'ملاحظة داخلية') : '') + '</div>' +
    '<nav class="complaint-page-tabs" aria-label="أقسام ملف السجل">' +
    [['complaint-summary','البيانات'],['complaint-attachments','المرفقات'],['complaint-notes','الملاحظات']].map(([target, title]) => '<button type="button" data-action="detail-section" data-target="' + target + '">' + title + '</button>').join('') +
    '</nav><div class="complaint-page-content"><div class="detail-grid"><div>' + summary + '<section class="detail-section" id="complaint-attachments"><h3>المرفقات الخاصة</h3></section>' +
    '</div><aside class="record-side" aria-label="الملاحظات">' + notes + '</aside></div></div></article>';
}

function detailModal(id){
  if(!authenticatedUser) return;
  if(!db.complaints.some(c=>c?.id===id)) return toast('الشكوى غير موجودة.','error');
  const changed=page!=='complaint-detail'||currentId!==id;
  if(page!=='complaint-detail') detailReturnPage=page;
  if(changed)routeScrollPositions.set(page,window.scrollY||0);
  closeModal();
  currentId=id;page='complaint-detail';
  if(changed) history.pushState({view:page,id},'', '#complaint/'+encodeURIComponent(id));
  const paint=()=>{render();if(changed)window.scrollTo?.({top:0,behavior:'instant'});};
  paint();
  $('#content')?.focus({preventScroll:true});
}
