'use strict';
const {dayKey}=require('../../lib/work-time');
const crypto=require('node:crypto');
const {recordTypeOf}=require('./service');
const presentation=require('./presentation');
const TYPES={complaint:'شكوى',inquiry:'استفسار',contact:'تواصل'};
const STATUS={draft:'غير مكتملة',new:'جديدة',in_progress:'قيد المعالجة',suspended:'معلّقة',awaiting_reply:'قيد المعالجة',awaiting_approval:'قيد المعالجة',closed:'مغلقة',cancelled:'ملغاة'};
const PRIORITY={normal:'عادية',high:'عالية',urgent:'عاجلة'};
const FIELDS=Object.freeze({id:'رقم السجل',recordType:'نوع السجل',created:'تاريخ التسجيل',firstContactDate:'أول تواصل',province:'المحافظة',entity:'الجهة',category:'التصنيف',status:'الحالة',priority:'الأولوية',summary:'الموضوع',name:'الاسم',phone:'الهاتف',due:'المهلة'});
const DEFAULT=['id','recordType','created','province','category','status'];
const FORMATS=Object.freeze({csv:'text/csv; charset=utf-8',tsv:'text/tab-separated-values; charset=utf-8',xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',pdf:'application/pdf',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',html:'text/html; charset=utf-8',txt:'text/plain; charset=utf-8',json:'application/json; charset=utf-8',xml:'application/xml; charset=utf-8',md:'text/markdown; charset=utf-8',svg:'image/svg+xml',rtf:'application/rtf',odt:'application/vnd.oasis.opendocument.text',ods:'application/vnd.oasis.opendocument.spreadsheet',zip:'application/zip'});
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const clean=v=>String(v??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'');
const esc=v=>clean(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const label=(key,value)=>{const map={recordType:TYPES,status:STATUS,priority:PRIORITY}[key];return map&&own(map,value)?map[value]:clean(value);};
function buildModel(service,query={}){
 const get=(k,max=200)=>typeof query[k]==='string'?query[k].trim().slice(0,max):'';
 const filters={};for(const k of ['from','to','province','category','status','priority']){const v=get(k);if(v)filters[k]=v;}
 for(const k of ['from','to'])if(filters[k]&&(!/^\d{4}-\d{2}-\d{2}$/.test(filters[k])||!Number.isFinite(Date.parse(filters[k]))||new Date(filters[k]).toISOString().slice(0,10)!==filters[k]))throw Object.assign(new Error('تاريخ غير صالح'),{status:400});
 if(filters.from&&filters.to&&filters.from>filters.to)throw Object.assign(new Error('الفترة غير صالحة'),{status:400});
 const type=get('recordType'),entity=get('entity');
 let rows=service.applyFilters(service.listComplaints(),filters).filter(c=>c&&(!type||recordTypeOf(c)===type)&&(!entity||c.entity===entity));
 if(rows.length>5000)throw Object.assign(new Error('حدد فترة أصغر: الحد 5000 سجل لكل تقرير'),{status:400});
 const requested=get('columns',500).split(',').filter(k=>own(FIELDS,k));
 const columns=[...new Set(requested.length?requested:DEFAULT)];
 const requestedSort=get('sort');
 const sort=own(FIELDS,requestedSort)?requestedSort:'created', direction=get('direction')==='asc'?1:-1;
 const arabicTime = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Damascus',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const value=(c,k)=>{
  const raw=c[k];
  if(['created','due','firstContactDate'].includes(k)&&typeof raw==='string'&&raw.includes('T')&&Number.isFinite(Date.parse(raw))){
   return dayKey(raw)+' '+arabicTime.format(new Date(raw));
  }
  return label(k,k==='recordType'?recordTypeOf(c):raw);
 };
 rows=rows.slice().sort((a,b)=>{
  const left=value(a,sort),right=value(b,sort);
  if(Boolean(left)!==Boolean(right))return left?-1:1;
  const timestampOrder=['created','due','firstContactDate'].includes(sort)?Date.parse(a[sort])-Date.parse(b[sort]):NaN;
  const order=Number.isFinite(timestampOrder)?timestampOrder:left.localeCompare(right,'ar',{numeric:true});
  return direction*order ||
    value(a,'id').localeCompare(value(b,'id'),'ar',{numeric:true});
 });
 const groupKey=['recordType','status','province','entity','category','priority'].includes(get('group'))?get('group'):'recordType';
 const groups=new Map();for(const c of rows){const k=value(c,groupKey)||'غير محدد';groups.set(k,(groups.get(k)||0)+1);}
 return {title:get('title',160)||'تقرير السجلات',description:get('description',2000),generatedAt:new Date().toISOString(),filters:{...filters,recordType:type,entity},columns:columns.map(key=>({key,label:FIELDS[key]})),rows:rows.map(c=>columns.map(k=>value(c,k))),count:rows.length,closed:rows.filter(c=>c.status==='closed').length,open:rows.filter(c=>!['closed','cancelled','draft'].includes(c.status)).length,drafts:rows.filter(c=>c.status==='draft').length,cancelled:rows.filter(c=>c.status==='cancelled').length,groupLabel:FIELDS[groupKey],groups:[...groups].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ar'))};
}
const csvCell=(v,sep)=>{let s=clean(v);if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return s.includes(sep)||/["\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};
let reportFontCss;
function imageFontStyle() {
 if (!reportFontCss) {
  const path=require('node:path'),fs=require('node:fs');
  const file=path.join(__dirname,'..','..','assets','fonts','cairo-arabic-wght-normal.woff2');
  reportFontCss='@font-face{font-family:ReportArabic;src:url(data:font/woff2;base64,'+
    fs.readFileSync(file).toString('base64')+') format("woff2");font-weight:200 1000;}';
 }
 return '<style>'+reportFontCss+'</style>';
}
function svg(m, standalone=true){
 const groups=m.groups.slice(0,20),max=Math.max(1,...groups.map(x=>x[1]));
 const start=standalone?136:12,height=start+34+groups.length*40;
 const header=standalone?'<rect width="900" height="94" fill="#163e34"/>'+
  '<text x="865" y="36" fill="#fff" font-size="23" font-weight="700">'+esc(shortLabel(m.title,60))+'</text>'+
  '<text x="865" y="65" fill="#e3f3eb" font-size="16">إجمالي السجلات '+m.count+' · المغلقة '+m.closed+'</text>'+
  '<text x="865" y="123" fill="#183e34" font-size="17" font-weight="700">'+esc(m.groupLabel)+'</text>':'';
 return '<svg xmlns="http://www.w3.org/2000/svg" lang="ar" role="img" width="900" height="'+height+'" viewBox="0 0 900 '+height+'"><title>'+esc(m.groupLabel)+'</title>'+imageFontStyle()+
  '<rect width="900" height="'+height+'" fill="#fff"/><g font-family="ReportArabic,Tahoma,Arial,sans-serif" direction="rtl" text-anchor="start">'+header+
  groups.map(([label,count],i)=>{
   const y=start+i*40,w=Math.round(count/max*380);
   return '<rect x="35" y="'+y+'" width="830" height="34" rx="5" fill="'+(i%2?'#fff':'#edf5f0')+'"/>'+
    '<text x="850" y="'+(y+22)+'" fill="#183e34" font-size="16">'+esc(shortLabel(label,36))+'</text>'+
    '<rect x="'+(460-w)+'" y="'+(y+8)+'" width="'+w+'" height="18" rx="4" fill="'+presentation.palette[i%presentation.palette.length]+'"/>'+
    '<text x="500" y="'+(y+22)+'" direction="ltr" text-anchor="middle" fill="#183e34" font-size="16">'+count+'</text>';
  }).join('')+(groups.length? '':'<text x="850" y="'+(start+20)+'" fill="#183e34">لا توجد مجموعات لعرضها</text>')+'</g></svg>';
}
function shortLabel(value,length){return value.length<=length?value:value.slice(0,length-1)+'…';}
function pdfTables(model){
 const tables=presentation.tableColumnGroups(model.columns).map(range=>({
  columns:range.map(i=>({...model.columns[i],width:reportColumnWidth(model.columns[i].key)})),
  rows:model.rows.map(row=>range.map(i=>row[i]))
 }));
 if(tables.length>1)tables.forEach((table,index)=>{table.title='أعمدة التقرير '+(index+1)+' / '+tables.length;});
 return tables;
}
function reportColumnWidth(key){
 return {summary:42,id:20,created:23,firstContactDate:19,due:21,phone:18,name:23,entity:25,status:18}[key]||18;
}
async function encodeReport(m,format){
 if(!own(FORMATS,format))throw new Error('صيغة غير مدعومة');
 const headers=m.columns.map(c=>c.label);
 if(format==='csv'||format==='tsv'){const sep=format==='csv'?',':'\t';return Buffer.from('\uFEFF'+[headers,...m.rows].map(r=>r.map(v=>csvCell(v,sep)).join(sep)).join('\r\n'));}
 if(format==='json')return Buffer.from(JSON.stringify(m,null,2)+'\n');
 if(format==='xml')return Buffer.from(presentation.xmlReport(m));
 if(format==='txt')return Buffer.from(presentation.plainReport(m));
 if(format==='md')return Buffer.from(presentation.markdownReport(m));
 if(format==='html')return Buffer.from(presentation.htmlReport(m,svg(m,false)));
 if(format==='svg')return Buffer.from(svg(m));
 if(format==='rtf')return Buffer.from(presentation.rtfReport(m));
 if(format==='odt'||format==='ods')return presentation.openDocument(m,format,FORMATS[format]);
 if(format==='pdf')return require('../../lib/simple-pdf').buildSimplePdf({
  title:m.title,lines:[m.description,presentation.summary(m)].filter(Boolean),tables:pdfTables(m)
 });
 if(format==='docx'){
  const paragraphs=[{text:'ملخص التقرير',heading:true},{text:m.description},
    {text:presentation.summary(m)},
    ...presentation.metadata(m).map(([key,value])=>({text:key+' · '+value})),
    {text:'التوزيع حسب '+m.groupLabel,heading:true},...m.groups.map(([label,count])=>({text:label+' · '+count})),
    {text:'تفاصيل السجلات',heading:true}];
  for(const [index,row] of m.rows.entries()){
   const idIndex=m.columns.findIndex(column=>column.key==='id');
   paragraphs.push({text:idIndex>=0&&row[idIndex]?'السجل '+row[idIndex]:'السجل '+(index+1),heading:true});
   paragraphs.push(...row.map((value,i)=>({text:headers[i]+' · '+(value||'—')})));
  }
  return require('../../lib/word-export').buildWordDocument({title:m.title,paragraphs,integrityHash:crypto.createHash('sha256').update(JSON.stringify(m)).digest('hex')});
 }
 if(format==='xlsx'){
  const ExcelJS=require('exceljs'),book=new ExcelJS.Workbook();
  const {styleReportRows}=require('../../lib/excel-export');
  const sheet=book.addWorksheet('السجلات',{views:[{rightToLeft:true,state:'frozen',ySplit:3}]});
  sheet.addRows([[m.title],[m.description||presentation.summary(m)],headers,...m.rows.map(row=>row.map(clean))]);
  styleReportRows(sheet,3,m.columns.map(column=>reportColumnWidth(column.key)));
  const stats=book.addWorksheet('الملخص',{views:[{rightToLeft:true,state:'frozen',ySplit:3}]});
  stats.addRows([[m.title],[presentation.summary(m)],['المؤشر','القيمة'],...presentation.indicators(m),...presentation.metadata(m),['التوزيع حسب '+m.groupLabel,'العدد'],...m.groups]);
  styleReportRows(stats,3,[52,20]);
  return Buffer.from(await book.xlsx.writeBuffer());
 }
 if(format==='zip'){const JSZip=require('jszip'),zip=new JSZip();for(const f of Object.keys(FORMATS).filter(value=>value!=='zip'))zip.file('report.'+f,await encodeReport(m,f));
  zip.file('README.txt',m.title+'\n'+presentation.summary(m)+'\n'+presentation.metadata(m).map(([k,v])=>k+' · '+v).join('\n'));return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});}
}
module.exports={buildModel,encodeReport,FORMATS,FIELDS};
