'use strict';

const crypto = require('node:crypto');
const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,'');
const esc = value => clean(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
const palette = ['#14705b','#225b83','#a46121','#6954a1','#8c426c','#396747'];
const filterNames = {from:'من',to:'إلى',recordType:'النوع',status:'الحالة',entity:'الجهة',province:'المحافظة',priority:'الأولوية',category:'التصنيف'};
const indicators = m => [['إجمالي السجلات',m.count],['مفتوحة',m.open ?? m.count-m.closed],['مغلقة',m.closed],['غير مكتملة',m.drafts ?? 0],['ملغاة',m.cancelled ?? 0]];
const summary = m => indicators(m).map(([key,value])=>key+' '+value).join(' · ');
const statusNames={new:'جديدة',in_progress:'قيد المعالجة',suspended:'معلّقة',awaiting_reply:'قيد المعالجة',awaiting_approval:'قيد المعالجة',draft:'غير مكتملة',closed:'مغلقة',cancelled:'ملغاة'};
const filterValues={status:statusNames,recordType:{complaint:'شكوى',inquiry:'استفسار',contact:'تواصل'},priority:{normal:'عادية',high:'عالية',urgent:'عاجلة'}};
const reportDate=new Intl.DateTimeFormat('ar-SY-u-nu-latn',{timeZone:'Asia/Damascus',dateStyle:'short',timeStyle:'short'});
const metadata = m => [['أُنشئ في',Number.isFinite(Date.parse(m.generatedAt))?reportDate.format(new Date(m.generatedAt)):m.generatedAt],
  ...Object.entries(m.filters||{}).filter(([,value])=>value).map(([key,value])=>{
    const names=filterValues[key];
    return [filterNames[key]||key,names?String(value).split(',').map(v=>Object.hasOwn(names,v)?names[v]:v).join('، '):value];
  })].filter(([,v])=>v);

function tableColumnGroups(columns) {
  const id=columns.findIndex(column=>column.key==='id');
  const rest=columns.map((_,i)=>i).filter(i=>i!==id);
  const result=[];
  for(let offset=0;offset<rest.length||!result.length;offset+=6){
    const range=rest.slice(offset,offset+6);
    if(id>=0)range.unshift(id);
    result.push(range);
  }
  return result;
}
const attrs = (key,value) => ' '+key+'="'+esc(value)+'"';

function offlineTable() {
  const search=document.getElementById('report-search'), state=document.getElementById('report-status');
  const count=document.getElementById('report-visible'), body=document.querySelector('#report-records tbody');
  const heads=[...document.querySelectorAll('#report-records th')], rows=[...body.rows];
  const norm=text=>text.normalize('NFKC').replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)-(d.charCodeAt(0)<1776?1632:1776)))
    .replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  const data=new Map(rows.map(row=>[row,[...row.cells].map(cell=>norm(cell.textContent))]));
  function refresh(){
    const query=norm(search.value), terms=query.split(' ').filter(Boolean), compact=query.replace(/ /g,'');
    let n=0;
    for(const row of rows){
      const fields=data.get(row);
      const found=terms.every(term=>fields.some(field=>field.includes(term))) ||
        (/^\d{3,}$/.test(compact)&&fields.some(field=>field.replace(/ /g,'').includes(compact)));
      row.hidden=!found||Boolean(state.value&&row.dataset.status!==state.value);
      if(!row.hidden)n++;
    }
    count.textContent=n+' / '+rows.length;
    document.getElementById('report-empty').hidden=n>0;
  }
  search.addEventListener('input',refresh);
  state.addEventListener('change',refresh);
  document.getElementById('report-print').addEventListener('click',()=>window.print());
  for(const [i,head] of heads.entries())head.querySelector('button').addEventListener('click',()=>{
    const ascending=head.getAttribute('aria-sort')!=='ascending';
    heads.forEach(item=>item.removeAttribute('aria-sort'));
    head.setAttribute('aria-sort',ascending?'ascending':'descending');
    rows.sort((a,b)=>{
      const left=data.get(a)[i],right=data.get(b)[i];
      if(Boolean(left)!==Boolean(right))return left?-1:1;
      return (ascending?1:-1)*left.localeCompare(right,'ar',{numeric:true});
    });
    body.append(...rows);
  });
  refresh();
}
const script='('+offlineTable.toString()+')();';
const hash=crypto.createHash('sha256').update(script).digest('base64');
const css=[
  'html{font-family:ReportArabic,Tahoma,Arial,sans-serif;color:#193b34;background:#edf4f0}*{box-sizing:border-box}body{margin:0;line-height:1.65}main{max-width:1450px;margin:auto;padding:clamp(12px,3vw,38px)}',
  'header{background:linear-gradient(130deg,#17394b,#146353);color:white;border-bottom:6px solid #e8b76a;border-radius:18px;padding:clamp(18px,4vw,46px)}header p{color:#bfe3d8;margin:0}h1{font-size:clamp(26px,5vw,48px);margin:4px 0 12px;overflow-wrap:anywhere}.description{white-space:pre-wrap}',
  'nav,.tools{display:flex;flex-wrap:wrap;gap:9px;align-items:end;margin-top:12px}nav a,nav button{background:#ffffff17;border:1px solid #c9e7de;color:white;padding:7px 13px;border-radius:8px;font:inherit;text-decoration:none;cursor:pointer}',
  '.indicators{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:12px;margin:16px 0}.indicators article,.scope,.chart,.records{border:1px solid #d0e1da;border-radius:13px;background:white;padding:13px}.indicators article{border-top:4px solid var(--accent)}.indicators strong{display:block;color:var(--accent);font-size:30px}',
  '.scope{display:flex;flex-wrap:wrap;gap:10px 21px}.scope dt{color:#4f6a61;font-size:12px}.scope dd{margin:0;overflow-wrap:anywhere}.chart summary{cursor:pointer;font-weight:bold}.chart svg{width:100%;height:auto;max-height:680px}.records{margin-top:15px}.records h2{margin:0}',
  '.tools label{display:grid;gap:4px}.tools input,.tools select{font:inherit;border:1px solid #8fa99f;border-radius:7px;padding:6px 8px;max-width:100%}.tools output{margin-inline-start:auto;background:#e8f2ed;padding:7px;border-radius:7px}.table-wrap{overflow:auto;max-height:67vh;margin-top:12px;border:1px solid #d4e3dc;border-radius:9px}',
  'table{border-spacing:0;width:100%;min-width:440px}th,td{text-align:right;padding:9px 11px;white-space:pre-wrap;overflow-wrap:anywhere;border-bottom:1px solid #dce7e1;vertical-align:top}th{position:sticky;top:0;background:#204f50;color:white}th button{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer;text-align:right}th[aria-sort] button{text-decoration:underline}tbody tr:nth-child(odd){background:#f1f7f3}td[data-key=summary]{min-width:220px}',
  '.status{display:inline-block;padding:2px 8px;border-radius:12px;background:#e7eff6;color:#244c66}.status[data-value=مغلقة]{background:#dcefe5;color:#145740}.status[data-value=ملغاة]{background:#f9e4e4;color:#792e2e}[hidden]{display:none!important}:focus-visible{outline:3px solid #ab691d;outline-offset:3px}',
  '@media print{html{background:white}main{padding:0}header,th,.indicators article,.status{print-color-adjust:exact;-webkit-print-color-adjust:exact}nav,.tools{display:none}.table-wrap{max-height:none;overflow:visible}thead{display:table-header-group}th{position:static}tr,.chart,.indicators{break-inside:avoid}table{min-width:0}}'
].join('');

function htmlReport(m, chart) {
  const statusIndex=m.columns.findIndex(c=>c.key==='status');
  const statuses=statusIndex<0?[]:[...new Set(m.rows.map(row=>row[statusIndex]).filter(Boolean))];
  const headings=m.columns.map(col=>'<th scope="col"><button type="button">'+esc(col.label)+' <span aria-hidden="true">↕</span></button></th>').join('');
  const rows=m.rows.map(row=>'<tr'+attrs('data-status',row[statusIndex])+'>'+row.map((value,i)=>{
    const key=m.columns[i].key, numeric=['phone','id','created','due','firstContactDate'].includes(key);
    const text=(numeric?'<bdi dir="ltr">':'')+esc(value||'—')+(numeric?'</bdi>':'');
    return '<td'+attrs('data-key',key)+'>'+(key==='status'?'<span class="status"'+attrs('data-value',value)+'>'+text+'</span>':text)+'</td>';
  }).join('')+'</tr>').join('');
  return '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; font-src data:; script-src &#39;sha256-'+hash+'&#39;">'+
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(m.title)+'</title><style>'+css+'</style></head><body><main>'+
    '<header><p>نظام الشكاوى والاستفسارات</p><h1>'+esc(m.title)+'</h1>'+(m.description?'<div class="description">'+esc(m.description)+'</div>':'')+
    '<nav><a href="#report-overview">الملخص</a><a href="#report-records">السجلات</a><button type="button" id="report-print">طباعة</button></nav></header>'+
    '<section id="report-overview"><div class="indicators">'+indicators(m).map(([label,n],i)=>'<article style="--accent:'+palette[[0,1,5,2,4][i]]+'"><span>'+label+'</span><strong>'+n+'</strong></article>').join('')+'</div>'+
    '<dl class="scope">'+metadata(m).map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>'+
    '<details class="chart" open><summary>التوزيع حسب '+esc(m.groupLabel)+'</summary>'+chart+'</details></section>'+
    '<section id="report-records" class="records"><h2>السجلات</h2><div class="tools"><label for="report-search">البحث داخل التقرير <input id="report-search" type="search"></label>'+
    '<label'+(statuses.length?'':' hidden')+' for="report-status">الحالة <select id="report-status"><option value="">كل الحالات</option>'+
    statuses.map(value=>'<option>'+esc(value)+'</option>').join('')+'</select></label><output id="report-visible" dir="ltr" aria-live="polite"></output></div>'+
    '<p id="report-empty" hidden>لا توجد سجلات مطابقة.</p><div class="table-wrap" tabindex="0"><table><thead><tr>'+headings+'</tr></thead><tbody>'+rows+
    '</tbody></table></div></section></main><script>'+script+'</script></body></html>';
}

const textSections=m=>[
  {title:m.title,items:[m.description,summary(m),...metadata(m).map(([k,v])=>k+' · '+v)].filter(Boolean)},
  {title:'التوزيع حسب '+m.groupLabel,items:m.groups.map(([k,n])=>k+' · '+n)},
  ...m.rows.map((row,index)=>({title:'السجل '+(index+1),items:row.map((value,i)=>m.columns[i].label+' · '+(value||'—'))}))
];
function plainReport(m) {
  return textSections(m).map(section=>section.title+'\n────────────────────────\n'+section.items.map(v=>clean(v).replace(/\r?\n/g,'\n  ')).join('\n')).join('\n\n');
}
function markdownReport(m) {
  const md=v=>clean(v).replace(/[\\|<>\x60*_{}\[\]#~]/g,c=>'\\'+c).replace(/\r?\n/g,' ');
  const table=(headers,rows)=>[headers,headers.map(()=>null),...rows].map(row=>'| '+row.map(v=>v===null?'---':md(v)).join(' | ')+' |').join('\n');
  return ['# '+md(m.title),md(m.description),md(summary(m)),...metadata(m).map(([k,v])=>'- **'+md(k)+'** '+md(v)),
    '## التوزيع حسب '+md(m.groupLabel),table([m.groupLabel,'العدد'],m.groups),'## السجلات',table(m.columns.map(c=>c.label),m.rows)].join('\n\n');
}
function xmlReport(m) {
  return '<?xml version="1.0" encoding="UTF-8"?>\n<report xml:lang="ar">\n  <title>'+esc(m.title)+'</title>\n  <description>'+esc(m.description)+
    '</description>\n  <count>'+m.count+'</count>\n  <generatedAt>'+esc(m.generatedAt)+'</generatedAt>\n'+
    '  <filters>\n'+Object.entries(m.filters||{}).filter(([,v])=>v).map(([k,v])=>'    <filter key="'+esc(k)+'">'+esc(v)+'</filter>\n').join('')+'  </filters>\n'+
    '  <columns>\n'+m.columns.map(c=>'    <column key="'+esc(c.key)+'">'+esc(c.label)+'</column>\n').join('')+'  </columns>\n'+
    '  <groups label="'+esc(m.groupLabel)+'">\n'+m.groups.map(([k,n])=>'    <group count="'+n+'">'+esc(k)+'</group>\n').join('')+'  </groups>\n'+
    '  <rows>\n'+m.rows.map(r=>'    <row>\n'+r.map((v,i)=>'      <field name="'+esc(m.columns[i].key)+'">'+esc(v)+'</field>\n').join('')+'    </row>\n').join('')+
    '  </rows>\n</report>\n';
}
const rtfText=v=>clean(v).split('').map(c=>{const n=c.charCodeAt(0);return n>127?'\\u'+(n>32767?n-65536:n)+'?':
  c.replace(/[\\{}]/g,'\\$&').replace(/\r/g,'').replace(/\n/g,'\\line ');}).join('');
function rtfReport(m) {
  return '{\\rtf1\\ansi\\ansicpg1252\\uc1\\deff0{\\fonttbl{\\f0 Arial;}}{\\colortbl;\\red22\\green82\\blue69;\\red28\\green56\\blue49;}'+
    textSections(m).map(section=>'\\pard\\rtlpar\\qr\\sb140\\sa120\\b\\cf1\\fs28 '+rtfText(section.title)+'\\b0\\par '+
      section.items.map(v=>'\\pard\\rtlpar\\qr\\sa90\\cf2\\fs22 '+rtfText(v)+'\\par ').join('')).join('')+'}';
}

async function openDocument(m, format, mime) {
  const JSZip=require('jszip'), zip=new JSZip();
  zip.file('mimetype',mime,{compression:'STORE'});
  const ns=' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.2"';
  const p=(v,name='Body')=>'<text:p text:style-name="'+name+'">'+esc(v).replace(/\r?\n/g,'<text:line-break/>')+'</text:p>';
  const style=(name,family,props)=>'<style:style style:name="'+name+'" style:family="'+family+'">'+props+'</style:style>';
  const paragraph=(size,color,bold=false)=>'<style:paragraph-properties fo:text-align="right" style:writing-mode="rl-tb"/><style:text-properties fo:font-family="Arial" fo:font-size="'+size+'pt" style:font-size-complex="'+size+'pt" fo:color="'+color+'"'+(bold?' fo:font-weight="bold" style:font-weight-complex="bold"':'')+'/>';
  const cell=bg=>'<style:table-cell-properties fo:background-color="'+bg+'" fo:border="0.3pt solid #cbdcd4" fo:padding="0.10cm" fo:wrap-option="wrap"/>';
  const styles=[style('Title','paragraph',paragraph(20,'#14594a',true)),style('Heading','paragraph',paragraph(14,'#14594a',true)),
    style('Body','paragraph',paragraph(11,'#213e34')),style('Head','paragraph',paragraph(11,'#ffffff',true)),
    style('Rtl','table','<style:table-properties style:writing-mode="rl-tb"/>'),
    style('Wide','table-column','<style:table-column-properties style:column-width="5.8cm"/>'),
    style('Standard','table-column','<style:table-column-properties style:column-width="3.1cm"/>'),
    style('HeadCell','table-cell',cell('#205c51')),style('Tint','table-cell',cell('#edf5f0')),style('Plain','table-cell',cell('#ffffff'))].join('');
  const render=(row,index)=>'<table:table-row>'+row.map(value=>{
    const number=typeof value==='number';
    return '<table:table-cell table:style-name="'+(index<0?'HeadCell':index%2?'Plain':'Tint')+'" office:value-type="'+(number?'float':'string')+'"'+
      (number?' office:value="'+value+'"':'')+'>'+p(value,index<0?'Head':'Body')+'</table:table-cell>';
  }).join('')+'</table:table-row>';
  const dynamicStyles=[];
  const table=(name,headers,rows,wide=[])=>{
    const weights=headers.map((_,i)=>wide.includes(i)?1.8:1);
    const total=weights.reduce((a,b)=>a+b,0);
    const columns=weights.map((weight,i)=>{
      if(format==='ods') return wide.includes(i)?'Wide':'Standard';
      const name='DocumentColumn'+dynamicStyles.length;
      dynamicStyles.push(style(name,'table-column','<style:table-column-properties style:column-width="'+(16*weight/total).toFixed(3)+'cm"/>'));
      return name;
    });
    return '<table:table table:name="'+esc(name)+'" table:style-name="Rtl">'+
      columns.map(column=>'<table:table-column table:style-name="'+column+'"/>').join('')+
      '<table:table-header-rows>'+render(headers,-1)+'</table:table-header-rows>'+rows.map(render).join('')+'</table:table>';
  };
  const stats=table('المؤشرات',['المؤشر','العدد'],indicators(m),[0]);
  const groups=table('التوزيع',[m.groupLabel,'العدد'],m.groups,[0]);
  const indices=format==='odt'?tableColumnGroups(m.columns):[m.columns.map((_,i)=>i)];
  const main=indices.map((range,index)=>table('السجلات'+(indices.length>1?' '+(index+1):''),
    range.map(i=>m.columns[i].label),m.rows.map(row=>range.map(i=>row[i])),
    range.flatMap((column,i)=>['summary','name','entity'].includes(m.columns[column].key)?[i]:[]))).join('');
  const body=format==='odt'?'<office:text>'+p(m.title,'Title')+p(m.description)+metadata(m).map(([k,v])=>p(k+' · '+v)).join('')+
    p('المؤشرات','Heading')+stats+p('التوزيع','Heading')+groups+p('السجلات','Heading')+main+'</office:text>':
    '<office:spreadsheet>'+main+stats+groups+'</office:spreadsheet>';
  zip.file('content.xml','<?xml version="1.0" encoding="UTF-8"?><office:document-content'+ns+'><office:automatic-styles>'+styles+dynamicStyles.join('')+
    '</office:automatic-styles><office:body>'+body+'</office:body></office:document-content>');
  zip.file('META-INF/manifest.xml','<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="'+mime+'"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>');
  return zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}

module.exports={palette,tableColumnGroups,metadata,summary,indicators,htmlReport,plainReport,markdownReport,xmlReport,rtfReport,openDocument};
