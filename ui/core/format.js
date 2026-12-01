function workDayKey(value){const d=new Date(value);if(!Number.isFinite(d.getTime()))return '';return new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Damascus',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);}
function esc(s=''){return String(s).replace(/[&<>"']/g,c=>({'&':'&'+'amp;','<':'&'+'lt;','>':'&'+'gt;','"':'&'+'quot;',"'":'&#39;'}[c]));}
function normalizeSearchDigits(value=''){
 return String(value).replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)-(c.charCodeAt(0)<1776?1632:1776)));
}
function parseComplaintAmount(value=''){
  const normalized=normalizeSearchDigits(value).trim().replace('٫','.');
  if(!normalized)return null;
  return /^\d{1,12}(?:\.\d{1,2})?$/.test(normalized)?Number(normalized):NaN;
}
function complaintAmountText(amount){
  return Number.isFinite(amount)?new Intl.NumberFormat('ar-SY-u-nu-latn',{maximumFractionDigits:2}).format(amount):'';
}
function norm(s=''){return normalizeSearchDigits(s).normalize('NFKD').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/[ىئي\u06CC]/g,'ي').replace(/[\u06A9]/g,'ك').replace(/ة/g,'ه').replace(/ؤ/g,'و').replace(/ئ/g,'ي').replace(/ء/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
function phoneNorm(s=''){let n=normalizeSearchDigits(s).replace(/[^\d+]/g,'');if(n.startsWith('+963'))n='0'+n.slice(4);if(n.startsWith('963'))n='0'+n.slice(3);return n;}
function recordSearchScore(c, query){
 if(!query)return 1;
 const compact=query.replace(/ /g,'');
 const id=norm(c.id);
 if(id.replace(/ /g,'')===compact)return 9;
 if(/^[\da-z]{2,}$/i.test(compact)&&/\d/.test(compact)){
  const number=/^\d+$/.test(compact);
  const ref=String(c.details||'').match(/(?:^|\n)رقم المعاملة أو الطلب\s+([^\n]+)/u)?.[1];
  if(ref&&norm(ref).replace(/ /g,'')===compact)return 8;
  if(number&&compact.length>=7&&c.phone&&phoneNorm(query)===phoneNorm(c.phone))return 8;
  const serial=id.split(' ').at(-1)||'';
  if(number&&/^\d+$/.test(serial)&&serial.replace(/^0+(?=\d)/,'')===compact.replace(/^0+(?=\d)/,''))return 7;
  if(ref&&compact.length>=3&&norm(ref).replace(/ /g,'').includes(compact))return 4;
  if(number&&compact.length>=4&&norm(c.phone).replace(/ /g,'').includes(compact))return 4;
 }
 const haystack=norm([c.id,c.name,c.phone,c.summary,c.details,c.province,c.entity,c.category,c.nature,statusLabel(c.status),c.recordType||'complaint'].join(' '));
 if(haystack.includes(query))return 3;
 return query.split(' ').every(term=>haystack.includes(term))?2:0;
}
function dateText(v){if(!v)return '—';const d=new Date(v);if(Number.isNaN(+d))return '—';return new Intl.DateTimeFormat('ar-SY-u-nu-latn',{timeZone:'Asia/Damascus',day:'2-digit',month:'short',year:'numeric'}).format(d);}
function timeText(v){if(!v)return '—';const d=new Date(v);if(Number.isNaN(+d))return '—';return new Intl.DateTimeFormat('ar-SY-u-nu-latn',{timeZone:'Asia/Damascus',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}).format(d);}
function ageDays(c){return Math.max(0,Math.floor((Date.now()-new Date(c.created).getTime())/86400000));}
// The generated reference and real subject are the only completion requirements.
function missingFields(c){
  if(!c||c.archivedAt||['closed','cancelled'].includes(c.status))return [];
  const missing=[],blank=value=>!String(value||'').trim();
  if(blank(c.id))missing.push({key:'id',label:'رقم السجل',level:'action'});
  if(blank(c.summary)||String(c.summary).trim()==='مسودة بانتظار الاستكمال')missing.push({key:'summary',label:'الموضوع',level:'action'});
  return missing;
}
function isIncomplete(c){return missingFields(c).length>0;}
function missingFieldsHtml(c){
  const missing=missingFields(c);
  return [['action','لاستكمال المتابعة'],['recommended','يُستحسن استكمال']].map(([level,label])=>{
    const fields=missing.filter(item=>item.level===level);
    return fields.length?'<p class="small-copy missing-reason">'+label+': '+fields.map(item=>esc(item.label)).join('، ')+'</p>':'';
  }).join('');
}
function isLate(c){return !c.archivedAt && db.settings.slaApproved && !['closed','cancelled','draft'].includes(c.status) && Number.isFinite(new Date(c.due).getTime()) && Date.now()>new Date(c.due).getTime();}
function isDueSoon(c,now=Date.now()){const due=Date.parse(c?.due);return Boolean(c&&!c.archivedAt&&db.settings.slaApproved&&!['closed','cancelled','draft'].includes(c.status)&&Number.isFinite(due)&&due>now&&due<=now+48*60*60*1000);}
function statusLabel(s){return ({draft:'غير مكتملة',new:'جديدة',in_progress:'قيد المعالجة',awaiting_reply:'قيد المعالجة',awaiting_approval:'قيد المعالجة',closed:'مغلقة',cancelled:'ملغاة'})[s]||s;}
function statusClass(s){return ({draft:'new',new:'new',in_progress:'progressing',awaiting_reply:'progressing',awaiting_approval:'progressing',closed:'closed',cancelled:'closed'})[s]||'closed';}
function recordOptions(key, items = db.settings?.[key]) {
  const cleared = db.settings?.clearedOptionLists;
  return Array.isArray(items) && (items.length || (Array.isArray(cleared) && cleared.includes(key)))
    ? items : seed.settings[key] || [];
}
function ensureManagedSettings() {
  db.settings ||= {};
  for (const key of ['categories','entities','provinces','natures','priorities']) {
    const items = recordOptions(key);
    if (items !== db.settings[key]) db.settings[key] = [...items];
  }
  db.settings.categoryDescriptions ||= {};
  db.settings.entityDescriptions ||= {};
  db.settings.natureDescriptions ||= {};
}

function priorityLabel(p){ensureManagedSettings();return ({urgent:'عاجلة',high:'عالية',normal:'عادية'})[p]||db.settings.priorities.find(x=>x.value===p)?.label||p;}
function priorityClass(p){return ({urgent:'urgent',high:'high',normal:'normal'})[p]||'normal';}
function pillStatus(s){return '<span class="pill '+statusClass(s)+'">'+esc(statusLabel(s))+'</span>';}
function pillPriority(p){return '<span class="pill '+priorityClass(p)+'">'+esc(priorityLabel(p))+'</span>';}
function logEvent(c,event,detail,by=(authenticatedUser?.username||'النظام')){c.timeline.unshift({event,detail,by,at:new Date().toISOString()});c.updated=new Date().toISOString();}
function notify(title,body){db.notifications.unshift({id:Date.now(),title,body,date:new Date().toISOString(),read:false});persist();}
function toast(msg,type=''){const r=$('#toastRegion');const el=document.createElement('div');el.className='toast '+type;el.textContent=msg;r.append(el);setTimeout(()=>el.remove(),3500);return type==='error'||type==='warn'?false:undefined;}
function countStatus(s){return db.complaints.filter(c=>!c.archivedAt&&(c.status===s||(s==='in_progress'&&['awaiting_reply','awaiting_approval'].includes(c.status)))).length;}
function pendingApprovals(){return db.complaints.filter(c=>!c.archivedAt&&c.reply&&['review','approval'].includes(c.reply.status));}
function lateComplaints(){return db.complaints.filter(isLate);}
function referralList(){return db.complaints.filter(c=>!c.archivedAt).flatMap(c=>(c.referrals||[]).map((r,i)=>({...r,complaintId:c.id,complaintSummary:c.summary,refIndex:i})));}
function pageTitle(){return ({dashboard:'لوحة المتابعة',complaints:'سجل الشكاوى والاستفسارات',referrals:'إدارة الإحالات',replies:'الردود والاعتماد',notifications:'مركز الإشعارات',reports:'التقارير التشغيلية',settings:'الإعدادات','complaint-detail':'ملف الشكوى'})[page]||'لوحة المتابعة';}
function navCounts(){$('#navComplaintsCount').textContent=db.complaints.length;$('#navReferralsCount').textContent=referralList().filter(r=>!r.response).length;$('#navNotificationsCount').textContent=db.notifications.filter(n=>!n.read).length;$('#topUnread').style.display=db.notifications.some(n=>!n.read)?'block':'none';}

function glassPreference(){try{return localStorage.getItem('complaints-reduce-transparency')==='true';}catch(_){return false;}}
function setGlassPreference(value){document.documentElement?.classList.toggle('reduce-transparency',value);try{localStorage.setItem('complaints-reduce-transparency',String(value));}catch(_){} }
function enhanceGlassDetail(){
 const article=$('.complaint-page');if(!article)return;
 const c=db.complaints.find(x=>x.id===currentId);if(!c)return;
 const title=$('.complaint-page-heading h1',article);if(title)title.style.viewTransitionName='complaint-title';
 $$('.row-check').forEach(check=>{if(check.dataset.id===currentId)check.closest?.('tr')?.classList.add('is-selected');});
 const reason=$('#statusReason');if(reason)reason.closest?.('.form-field')?.classList.add('reason-sheet');
 if($('#detailStatus'))updateReasonSheet();
}
function updateReasonSheet(){const reason=$('#statusReason');if(reason){const next=$('#detailStatus')?.value;const current=db.complaints.find(c=>c.id===currentId);const required=Boolean(next)&&(['closed','cancelled'].includes(next)||['closed','cancelled'].includes(current?.status));reason.required=required;const wrap=reason.closest?.('.form-field');if(wrap)wrap.hidden=!required;}}
function scrollComplaintSection(target,source){
 const allowed=new Set(['complaint-summary','complaint-attachments','complaint-actions','complaint-referrals','complaint-timeline','complaint-notes']);
 if(!allowed.has(target))return;
 const section=document.getElementById(target);if(!section)return;
 $$('[data-action="detail-section"]').forEach(tab=>{if(tab===source)tab.setAttribute('aria-current','location');else tab.removeAttribute('aria-current');});
 section.scrollIntoView?.({behavior:document.documentElement?.dataset.motion==='off'||window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});
 section.setAttribute('tabindex','-1');section.focus?.({preventScroll:true});
}
async function chooseWorkflowStep(status){
 const complaint=db.complaints.find(item=>item.id===currentId);let select=$('#detailStatus');
 if(complaint&&!select&&typeof openRecordStatus==='function'){openRecordStatus(currentId);select=$('#detailStatus');}
 if(!complaint||!select||!uiCan('complaints.status'))return toast('لا تملك صلاحية تغيير حالة الشكوى.','error');
 const allowed={draft:['new','cancelled'],new:['in_progress','cancelled','draft'],in_progress:['closed','cancelled'],awaiting_reply:['in_progress','closed','cancelled'],awaiting_approval:['in_progress','closed','cancelled'],closed:uiCan('complaints.reopen')?['in_progress']:[],cancelled:uiCan('complaints.reopen')?['in_progress']:[]};
 if(!(allowed[complaint.status]||[]).includes(status))return toast('انتقال الحالة غير مسموح.','error');
 select.value=status;updateReasonSheet();
 if(['closed','cancelled'].includes(status)){
  // The status editor is now a dialog.
  const reason=$('#statusReason');
  if(!reason?.value.trim()){reason?.focus();return toast('اكتب سبب الإغلاق أو الإلغاء، ثم أكد الانتقال.','warn');}
  if(!confirm('تأكيد '+statusLabel(status)+' الشكوى؟ سيتم توثيق السبب في سجل التدقيق.'))return;
 }
 await changeStatus(currentId);
}
function commandPalette(){
 if(!authenticatedUser)return;
 modal('لوحة الأوامر','ابحث في الشكاوى والصفحات والإجراءات — Ctrl+K','<input class="field" id="commandQuery" aria-label="بحث الأوامر" autocomplete="off" placeholder="رقم الشكوى أو الاسم أو الإجراء"><div class="command-list" id="commandResults"></div>');
 renderCommands('');$('#commandQuery')?.focus();
}
function renderCommands(query){
 const q=norm(query),mount=$('#commandResults');if(!mount)return;
 const highlight=text=>{const raw=String(text||''),at=raw.toLowerCase().indexOf(query.toLowerCase());return query&&at>=0?esc(raw.slice(0,at))+'<mark>'+esc(raw.slice(at,at+query.length))+'</mark>'+esc(raw.slice(at+query.length)):esc(raw);};
 const records=q?db.complaints.filter(c=>!c.archivedAt).map(c=>({c,score:recordSearchScore(c,q)})).filter(match=>match.score).sort((a,b)=>b.score-a.score).slice(0,15).map(match=>match.c):recentComplaintIds.map(id=>db.complaints.find(c=>c.id===id)).filter(Boolean).slice(0,6);
 const pages=[['dashboard','لوحة العمل'],['complaints','سجل الشكاوى'],['reports','التقارير'],['settings','الإعدادات']].filter(x=>!q||norm(x[1]).includes(q));
 mount.innerHTML='<h3>'+(q?'الشكاوى':'آخر ما فتحته')+'</h3>'+records.map(c=>'<button data-action="detail" data-id="'+esc(c.id)+'">'+highlight(c.summary)+'<small dir="ltr">'+highlight(c.id)+'</small></button>').join('')+'<h3>الصفحات</h3>'+pages.map(([id,label])=>'<button data-action="command-page" data-page-target="'+id+'">'+highlight(label)+'</button>').join('')+(authenticatedUser.role!=='reviewer'&&(!q||norm('تسجيل شكوى جديدة').includes(q))?'<h3>إجراءات</h3><button data-action="new-complaint">＋ تسجيل شكوى جديدة</button>':'')+(!records.length&&!pages.length?'<p>لا توجد نتائج مطابقة.</p>':'');
}
function csvSafe(value){if(value==null)return "";const s=String(value);return /^[\x00-\x1F\s]*[=+\-@]/.test(s)?"'"+s:s;}
async function exportCsv(ids){ return previewRegistryExport('csv', ids); }
async function exportSelected(){if(!selectedIds.size)return;return previewRegistryExport('csv',[...selectedIds]);}
async function exportXlsx(){
  if(page==='reports')return exportReport('xlsx');
  return previewRegistryExport('xlsx');
}