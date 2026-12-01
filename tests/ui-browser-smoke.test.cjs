'use strict';
const assert=require('node:assert/strict');
const test=require('node:test');
const vm=require('node:vm');
const {assembleUiBundle}=require('../lib/ui-bundle');

function createFakeBrowser(role='admin',initialReply=null,userId='u1',sharedLocalStorage=new Map()){
 const events=new Map(),windowEvents=new Map(),nodes=new Map(),historyEntries=[],downloads=[];
 const localStorage=sharedLocalStorage,sessionStorage=new Map();
 let timerId=0;const intakeTimers=new Map();
 const setMockTimeout=(fn,ms)=>{if(ms!==220&&ms!==350)return 0;const id=++timerId;intakeTimers.set(id,{fn,ms});return id;};
 const clearMockTimeout=id=>intakeTimers.delete(id);
 function runIntakeTimers(ms){for(const [id,timer] of [...intakeTimers])if(timer.ms===ms&&intakeTimers.delete(id))timer.fn();}
 function node(key){
  if(!nodes.has(key))nodes.set(key,{
   id:key.startsWith('#')?key.slice(1):key,innerHTML:'',textContent:'',value:'',hidden:false,style:{},dataset:{},
   classList:{add(){},remove(){},toggle(){return true},contains(){return false}},
   getAttribute(){return null;},setAttribute(){},removeAttribute(){},click(){downloads.push(this.download);},focus(){},scrollIntoView(){this.scrolled=true;},addEventListener(type,fn){events.set(key+':'+type,fn);},append(){},appendChild(){},remove(){},reset(){this.resetCalled=true;},
   closest(selector){return selector==='#newComplaintForm'&&/^c[A-Z]/.test(this.id)&&node('#modalRoot').innerHTML.includes('id="newComplaintForm"')?node('#newComplaintForm'):null;},
   querySelector(){return node('mock-dialog')},querySelectorAll(){return key==='#newComplaintForm'?[...nodes.values()].filter(item=>/^(?:cName|cPhone|cSource|cFirstContactDate|cCategory|cNature|cEntity|cProvince|cPriority|cOwner|cSummary|cDetails)$/.test(item.id)):[]},reportValidity(){return true}
  });
  return nodes.get(key);
 }
 const document={
  documentElement:node('html'),readyState:'interactive',
  body:{dataset:{},prepend(){},append(){},appendChild(){}},activeElement:null,
  querySelector(selector){if(selector==='[data-action="save-complaint"]')return node('#modalRoot').innerHTML.includes('data-action="save-complaint"')?node(selector):null;if(selector==='#newComplaintForm'&&!node('#modalRoot').innerHTML.includes('id="newComplaintForm"'))return null;if(['#syncImportFile','#syncPassword','#syncPasswordConfirm'].includes(selector)){const html=node(selector==='#syncImportFile'?'#content':'#modalRoot').innerHTML;if(!html.includes('id="'+selector.slice(1)+'"'))return null;}if(selector.startsWith('#')||selector==='.env-chip'||selector==='.prototype-note')return node(selector);return null;},
  querySelectorAll(selector){if(selector==='.nav-link')return[node('nav-dashboard'),node('nav-registry')];if(selector==='.row-check'){const a=node('row-check-a'),b=node('row-check-b');a.dataset.id='SY-2026-10001';b.dataset.id='SY-2026-10002';return[a,b];}return[];},
  addEventListener(type,fn){const previous=events.get(type);events.set(type,previous?event=>{previous(event);return fn(event);}:fn);},
  getElementById(id){return node('#'+id);},
  createElement(){return node('created-node');},
  contains(){return true;}
 };
 const location={hash:''};
 const history={
  pushState(_state,_title,url){historyEntries.push(url);location.hash=url;},
  replaceState(_state,_title,url){historyEntries.push('replace:'+url);location.hash=url;}
 };
 const window={scrollY:0,scrollTo({top}){this.scrollY=top;},setTimeout:()=>0,history,location,addEventListener(type,fn){windowEvents.set(type,fn);},dispatchEvent(){}};
 const state={complaints:[{
  id:'SY-2026-10001',name:'اختبار',phone:'0912345678',province:'دمشق',category:'استفسار',
  entity:'مديرية عامة',priority:'normal',status:'new',owner:'admin',
  summary:'شكوى اختبارية',details:'معلومات للاختبار فقط',created:'2026-10-30T00:00:00Z',
  updated:'2026-11-01T00:00:00Z',due:'2026-11-09T00:00:00Z',
  notes:[],timeline:[],referrals:[],reply:initialReply
 }],notifications:[],templates:[],settings:{slaDays:7,slaApproved:false}};
 let revision=1,statusError=null;
 const calls=[];
 const fetch=async (url,options={})=>{
  calls.push({url,method:options.method||'GET',headers:options.headers||{},body:options.body});
  let response;
  if(url==='/api/auth/me')response={user:{id:userId,username:role,role}};
  else if(url==='/api/state'){
   if(options.method==='PUT')revision+=1;
   response=options.method==='PUT'?{saved:true,revision}:{state,revision};
  }
  else if(url==='/api/settings'&&options.method==='PUT'){state.settings=JSON.parse(options.body);revision+=1;response={saved:true,settings:state.settings,revision};}
  else if(url==='/api/complaints/SY-2026-10001'&&options.method==='DELETE'){state.complaints[0].archivedAt=new Date().toISOString();revision+=1;response={ok:true,revision};}
  else if(url==='/api/sync/preview')response={revision,incomingCount:1,added:1,removed:0,conflicts:[]};
  else if(url==='/api/sync/import')response={imported:true};
  else if(url==='/api/users'&&options.method==='POST')response={user:{id:'created',username:JSON.parse(options.body).username}};
  else if(url==='/api/csrf')response={csrfToken:'token-from-session'};
  else if(url==='/api/complaints'&&options.method==='POST'){
   const data=JSON.parse(options.body);
   const complaint={...data,id:'SY-2026-10002',status:data.asDraft?'draft':'new',
    created:new Date().toISOString(),updated:new Date().toISOString(),
    notes:[],timeline:[],referrals:[],reply:null};
   state.complaints.push(complaint);
   revision+=1;
   response={complaint,revision};
  }
  else if(url==='/api/complaints/SY-2026-10001'&&options.method==='PATCH'){
   Object.assign(state.complaints[0],JSON.parse(options.body));revision+=1;response={ok:true,revision};
  }else if(url.includes('/status')&&options.method==='PATCH'){
   if(statusError)return {ok:false,status:409,json:async()=>({error:statusError})};
   const record=state.complaints.find(c=>url.endsWith('/'+c.id+'/status'));
   record.status=JSON.parse(options.body).status;
   revision+=1;
   response={ok:true,revision};
  }else response={users:[]};
  return {ok:true,status:200,json:async()=>response,blob:async()=>new Blob(["synthetic export"])};
 };
 const context={
  document,window,history,location,fetch,
  sessionStorage:{getItem(key){return sessionStorage.get(key)||null},setItem(key,value){sessionStorage.set(key,String(value))},removeItem(key){sessionStorage.delete(key)}},
  localStorage:{getItem(key){return localStorage.get(key)||null},setItem(key,value){localStorage.set(key,String(value))},removeItem(key){localStorage.delete(key)}},
  structuredClone,URL,Date,Intl,console:{log(){},warn(){},error(){}},
  setTimeout:setMockTimeout,clearTimeout:clearMockTimeout,setInterval:()=>0,clearInterval(){},confirm:()=>true,
  CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail;}}
 };
 vm.runInNewContext(assembleUiBundle(),context,{filename:'app.bundle.js',timeout:4000});
 function click(action,id,dataset={}){
  const actionEl=node('action-'+action);actionEl.dataset={action,id,...dataset};actionEl.checked=dataset.checked;
  const target={closest(selector){
   if(selector==='[data-action]')return actionEl;
   if(selector==='[data-action="confirm-dialog-ok"],[data-action="confirm-dialog-cancel"]' && action.startsWith('confirm-dialog-'))
     return {getAttribute:()=>action};
   return null;
  }};
  return events.get('click')({target,preventDefault(){},stopPropagation(){}});
 }
 function navigate(page){
  const target={closest(selector){
   if(selector==='[data-page]')return{dataset:{page}};
   return null;
  }};
  return events.get('click')({target,preventDefault(){},stopPropagation(){}});
 }
 function goto(page){
  const target={closest(selector){
   if(selector==='[data-goto]')return{dataset:{goto:page}};
   return null;
  }};
  return events.get('click')({target,preventDefault(){},stopPropagation(){}});
 }
 return {node,events,windowEvents,location,historyEntries,click,navigate,goto,calls,state,window,downloads,localStorage,sessionStorage,runIntakeTimers,setStatusError(error){statusError=error;}};
}

test('dashboard quick links navigate to their requested page',async()=>{
 const ui=createFakeBrowser();
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.goto('complaints');
 assert.equal(ui.location.hash,'#complaints');
 assert.match(ui.node('#pageCrumb').textContent,/سجل الشكاوى/);
});

test('dashboard surfaces approved deadlines within 48 hours and opens only matching records',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const now=Date.now();
 ui.state.settings.slaApproved=true;
 ui.state.complaints[0].due=new Date(now+24*60*60*1000).toISOString();
 ui.state.complaints.push({...ui.state.complaints[0],id:'SY-2026-10002',status:'closed',due:new Date(now+12*60*60*1000).toISOString()});
 ui.state.complaints.push({...ui.state.complaints[0],id:'SY-2026-10003',status:'in_progress',due:new Date(now+72*60*60*1000).toISOString()});
 ui.goto('dashboard');
 assert.match(ui.node('#content').innerHTML,/مهل تستحق خلال 48 ساعة/);
 assert.match(ui.node('#content').innerHTML,/data-action="filter-due-soon"/);
 ui.click('filter-due-soon');
 const page=ui.node('#content').innerHTML;
 assert.match(page,/SY-2026-10001/);
 assert.doesNotMatch(page,/SY-2026-10002|SY-2026-10003/);
 ui.state.settings.slaApproved=false;
 ui.goto('dashboard');
 assert.doesNotMatch(ui.node('#content').innerHTML,/مهل تستحق خلال 48 ساعة/);
});

test('complaint drafts are scoped to the authenticated user and legacy unscoped drafts are ignored',async()=>{
 const shared=new Map([
  ['complaints-draft-v1',JSON.stringify({cSummary:'مسودة قديمة غير مرتبطة بحساب'})],
  ['complaints-draft-v1:u1',JSON.stringify({_ownerUserId:'u1',_savedAt:Date.now(),cPhone:'0912345678',cSummary:'مسودة الحساب الأول'})]
 ]);
 const other=createFakeBrowser('admin',null,'u2',shared);for(let i=0;i<20;i++)await Promise.resolve();
 await other.click('new-complaint');
 other.node('#cPhone').value='0912345678';other.events.get('input')({target:other.node('#cPhone')});
 assert.doesNotMatch(other.node('#duplicateMount').innerHTML,/استعادة المسودة/);
 assert.equal(shared.has('complaints-draft-v1'),false,'legacy drafts must not remain globally visible');
 const owner=createFakeBrowser('admin',null,'u1',shared);for(let i=0;i<20;i++)await Promise.resolve();
 await owner.click('new-complaint');
 owner.node('#cPhone').value='0912345678';owner.events.get('input')({target:owner.node('#cPhone')});
 assert.match(owner.node('#duplicateMount').innerHTML,/استعادة المسودة/);
});

test('complaint section tabs scroll to the matching section',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');ui.click('detail-section',undefined,{target:'complaint-summary'});
 assert.equal(ui.node('#complaint-summary').scrolled,true);
});

test('workflow step shortcut persists allowed transitions through the status API',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');ui.click('glass-step',undefined,{status:'in_progress'});
 for(let i=0;i<30;i++)await Promise.resolve();
 assert.ok(ui.calls.some(call=>call.url.endsWith('/status')&&call.method==='PATCH'));
 assert.match(ui.node('#content').innerHTML,/قيد المعالجة/);
});

test('registry has no selection column or bulk actions',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.goto('complaints');const html=ui.node('#content').innerHTML;
 assert.doesNotMatch(html,/row-check|select-all|bulkMount|bulk-open|bulk-priority|export-selected|clear-selection/);
 assert.match(html,/SY-2026-10001/);
 assert.match(html,/data-action="print-complaint-cover"/);
});

test('UI loads server state then opens complaint as an independent accessible workspace',async()=>{
 const ui=createFakeBrowser();
 for(let i=0;i<20;i++)await Promise.resolve();
 assert.match(ui.node('#content').innerHTML,/مكتب الفرز والمتابعة/);
 ui.click('detail','SY-2026-10001');
 const page=ui.node('#content').innerHTML;
 assert.match(page,/class="complaint-page/);
 assert.match(page,/detail-workspace/);
 assert.doesNotMatch(page,/triage-split|id="complaintSearch"/);
 assert.match(page,/data-complaint-id="SY-2026-10001"/);
 assert.match(page,/id="complaint-summary"/);
 assert.doesNotMatch(page,/id="complaint-actions"/);
 assert.doesNotMatch(page,/id="complaint-reply"/);
 assert.doesNotMatch(page,/id="complaint-timeline"/);
 assert.match(page,/id="complaint-notes"/);
 assert.match(page,/data-action="detail-back"/);
 assert.equal(ui.location.hash,'#complaint/SY-2026-10001');
 ui.click('detail-back');
 assert.equal(ui.location.hash,'#dashboard');
 assert.doesNotMatch(ui.node('#content').innerHTML,/class="complaint-page/);
});

test('reviewer complaint page is marked readonly and URL restoration works',async()=>{
 const ui=createFakeBrowser('reviewer');
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');
 assert.match(ui.node('#content').innerHTML,/class="complaint-page readonly/);
 ui.location.hash='#complaints';
 ui.windowEvents.get('popstate')();
 assert.match(ui.node('#content').innerHTML,/سجل الشكاوى والاستفسارات/);
});

test('status change uses authenticated CSRF-protected API and refreshes authoritative page',async()=>{
 const ui=createFakeBrowser();
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');
 ui.node('#detailStatus').value='in_progress';
 ui.node('#statusReason').value='باشرت المعالجة';
 ui.click('change-status','SY-2026-10001');
 for(let i=0;i<40;i++)await Promise.resolve();
 const request=ui.calls.find(x=>x.url.includes('/status')&&x.method==='PATCH');
 assert.ok(request,'status change must use the status API');
 assert.equal(request.headers['X-CSRF-Token'],'token-from-session');
 assert.match(ui.node('#content').innerHTML,/قيد المعالجة/);
 assert.equal(ui.location.hash,'#complaint/SY-2026-10001');
});

test('closing from the registry keeps the reason on refusal and can open a fresh intake after success',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();
 const id=ui.state.complaints[0].id;
 ui.goto('complaints');
 await ui.click('complete-record',id);
 assert.match(ui.node('#modalRoot').innerHTML,/حفظ وإغلاق السجل/);
 ui.node('#detailStatus').value='closed';ui.node('#detailStatus').dataset.completeProcessing='true';
 ui.node('#statusReason').value='انتهت المتابعة';
 ui.setStatusError('أكمل الإحالة أولًا.');
 await ui.click('change-status',id,{addAnother:'true'});
 assert.equal(ui.state.complaints[0].status,'new');
 assert.match(ui.node('#modalRoot').innerHTML,/id="statusReason"/);
 assert.equal(ui.node('#statusReason').value,'انتهت المتابعة');
 ui.setStatusError(null);
 ui.node('action-change-status').disabled=false;
 await ui.click('change-status',id,{addAnother:'true'});
 assert.equal(ui.state.complaints[0].status,'closed');
 assert.equal(ui.location.hash,'#complaints');
 assert.match(ui.node('#modalRoot').innerHTML,/id="newComplaintForm"/);
 assert.match(ui.node('#modalRoot').innerHTML,/id="modalTitle">تسجيل شكوى/);
 assert.equal(ui.calls.filter(call=>call.url==='/api/complaints'&&call.method==='POST').length,0);
});

test('intake can save and continue or save and open the close form without closing the record early',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();
 await ui.click('new-complaint');
 ui.node('#cSummary').value='موضوع الحفظ الأول';
 await ui.click('save-and-new');
 assert.match(ui.node('#modalRoot').innerHTML,/id="newComplaintForm"/);
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/موضوع الحفظ الأول/);
 ui.node('#cSummary').value='موضوع الإغلاق';
 await ui.click('save-and-close-record');
 assert.match(ui.node('#modalRoot').innerHTML,/id="statusReason"/);
 assert.equal(ui.state.complaints.at(-1).status,'new');
 assert.equal(ui.calls.filter(call=>call.url==='/api/complaints'&&call.method==='POST').length,2);
 assert.equal(ui.calls.filter(call=>call.url.endsWith('/status')).length,0);
});

test('reviewer cannot call state transition endpoint from UI',async()=>{
 const ui=createFakeBrowser('reviewer');
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');
 ui.node('#detailStatus').value='in_progress';
 ui.click('change-status','SY-2026-10001');
 for(let i=0;i<15;i++)await Promise.resolve();
 assert.equal(ui.calls.filter(x=>x.url.includes('/status')).length,0);
});

test('all seven working pages render from the modular bundle without errors',async()=>{
 const ui=createFakeBrowser();
 for(let i=0;i<20;i++)await Promise.resolve();
 for(const page of ['dashboard','complaints','referrals','replies','notifications','reports','settings']){
  await ui.navigate(page);
  assert.ok(ui.node('#content').innerHTML.length>100,'empty route '+page);
  assert.equal(ui.location.hash,'#'+page);
 }
});

test('new complaint uses the authenticated creation endpoint and CSRF token',async()=>{
 const ui=createFakeBrowser();
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('new-complaint');
 ui.click('intake-pick-type',undefined,{type:'complaint'});
 ui.node('#cSummary').value='بلاغ جديد للاختبار';ui.node('#cDetails').value='بيانات وهمية';const fields=ui.node('#newComplaintForm').querySelectorAll('input, select, textarea');assert.ok(fields.some(field=>field.id==='cSummary'&&field.value==='بلاغ جديد للاختبار'),'summary control must be visible to the form reader');
 ui.node('#cProvince').value='دمشق';ui.node('#cCategory').value='خدمات عامة';ui.node('#cEntity').value='مديرية الخدمات العامة';
 ui.node('#cName').value='مواطن اختباري';ui.node('#cPhone').value='0912345678';ui.node('#cFirstContactDate').value='2026-10-19';
 const values={cPriority:'normal',cOwner:'admin'};for(const [key,val] of Object.entries(values))ui.node('#'+key).value=val;
 const form=ui.node('#modalRoot').innerHTML;assert.match(form,/id="newComplaintForm"/);assert.match(form,/data-action="save-complaint"/);
 ui.click('save-complaint');
 for(let i=0;i<50;i++)await Promise.resolve();
 const request=ui.calls.find(x=>x.url==='/api/complaints'&&x.method==='POST');
 assert.ok(request,'creation request not sent');
 assert.equal(request.headers['X-CSRF-Token'],'token-from-session');
 assert.match(ui.node('#content').innerHTML,/بلاغ جديد للاختبار/);
 assert.equal(JSON.parse(request.body).firstContactDate,'2026-10-19');
 assert.equal(ui.location.hash,'#complaints');
 assert.match(ui.node('#modalRoot').innerHTML,/data-action="intake-new"/);
 ui.click('intake-view','SY-2026-10002');
 for(const action of ['edit-complaint','complaint-more'])assert.ok(ui.node('#content').innerHTML.includes('data-action="'+action+'"'));
 ui.click('complaint-more','SY-2026-10002');
 for(const action of ['request-complaint-delete','export-complaint-pdf','export-complaint-word'])assert.ok(ui.node('#modalRoot').innerHTML.includes('data-action="'+action+'"'));
});

test('reviewer cannot open creation form',async()=>{
 const ui=createFakeBrowser('reviewer');
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('new-complaint');
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/id="newComplaintForm"/);
});

test('manager approval is confirmed by the server with CSRF and different author',async()=>{
 const ui=createFakeBrowser('admin',{status:'review',author:'staff-user',text:'رد تجريبي'});
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');
 ui.click('reply-approve','SY-2026-10001');
 for(let i=0;i<40;i++)await Promise.resolve();
 const request=ui.calls.find(x=>x.url.endsWith('/reply')&&x.method==='PATCH');
 assert.ok(request,'approval must be committed by API, not just local state');
 assert.equal(request.headers['X-CSRF-Token'],'token-from-session');
 assert.match(ui.node('#content').innerHTML,/معتمد/);
});

test('an unauthorized role cannot approve a reply',async()=>{
 for(const [role,author] of [['staff','different-author'],['reviewer','different-author']]){
  const ui=createFakeBrowser(role,{status:'review',author,text:'رد'});
  for(let i=0;i<20;i++)await Promise.resolve();
  ui.click('detail','SY-2026-10001');
  ui.click('reply-approve','SY-2026-10001');
  for(let i=0;i<20;i++)await Promise.resolve();
  assert.equal(ui.calls.filter(x=>x.url.endsWith('/reply')&&x.method==='PATCH').length,0,role+' must be denied');
 }
});

test('assignment is absent while priority changes persist with CSRF',async()=>{
 const ui=createFakeBrowser('admin');for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');assert.doesNotMatch(ui.node('#content').innerHTML,/assignOwner|إسناد المسؤول|المساعدون/);
 ui.node('#detailPriority').value='high';
 ui.click('change-priority','SY-2026-10001');
 for(let i=0;i<35;i++)await Promise.resolve();
 assert.ok(ui.calls.filter(x=>x.url==='/api/state'&&x.method==='PUT').length>=1);
});
test('a reviewer cannot persist assignment or priority changes',async()=>{
 const ui=createFakeBrowser('reviewer');
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.click('detail','SY-2026-10001');
 ui.node('#assignOwner').value='other-user';
 ui.click('assign-owner','SY-2026-10001');
 ui.node('#detailPriority').value='high';
 ui.click('change-priority','SY-2026-10001');
 for(let i=0;i<25;i++)await Promise.resolve();
 assert.equal(ui.calls.filter(x=>x.url==='/api/state'&&x.method==='PUT').length,0);
});


test('settings import survives absent startup input and rerender; password is masked and preview revision is submitted',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<20;i++)await Promise.resolve();
 for(let attempt=0;attempt<2;attempt++){
  ui.navigate('settings');
  const target={id:'syncImportFile',files:[{size:100,async text(){return '{"format":"synthetic-envelope"}';}}],value:'selected',classList:{contains(){return false;}}};
  const pending=ui.events.get('change')({target});
  for(let i=0;i<10;i++)await Promise.resolve();
  assert.match(ui.node('#modalRoot').innerHTML,/type="password"/);assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/id="syncPasswordConfirm"/);
  ui.node('#syncPassword').value='test-transfer-password';ui.node('action-confirm-sync-password').disabled=false;await ui.click('confirm-sync-password');
  assert.match(ui.node('#modalRoot').innerHTML,/تأكيد الدمج/);
  ui.node('action-confirm-sync-merge').disabled=false;await ui.click('confirm-sync-merge');await pending;
  assert.equal(target.value,'');ui.navigate('dashboard');
 }
 const imports=ui.calls.filter(c=>c.url==='/api/sync/import');assert.equal(imports.length,2);
 assert.equal(JSON.parse(imports[0].body).expectedRevision,1);assert.equal(JSON.parse(imports[0].body).merge,true);assert.equal(ui.calls.filter(c=>c.url==='/api/sync/preview').length,2);
 const target={id:'syncImportFile',files:[{size:1,async text(){return '{}';}}],classList:{contains(){return false;}}};
 const pending=ui.events.get('change')({target});for(let i=0;i<10;i++)await Promise.resolve();
 ui.events.get('keydown')({key:'Escape',target:{},preventDefault(){}});await pending;
 assert.equal(ui.calls.filter(c=>c.url==='/api/sync/import').length,2,'cancel must not submit a transfer');
});


test('legacy empty intake lists display local defaults without rewriting synchronized settings',async()=>{
 const ui=createFakeBrowser();
 for(let i=0;i<20;i++)await Promise.resolve();
 ui.state.settings.provinces=[];ui.state.settings.categories=[];ui.state.settings.entities=[];
 const settings=structuredClone(ui.state.settings);
 ui.click('new-complaint');
 ui.click('intake-pick-type',undefined,{type:'complaint'});ui.node('#cSummary').value='اختبار قوائم التصنيف';
 const html=ui.node('#modalRoot').innerHTML;
 assert.match(html,/<option value="دمشق"/);
 assert.match(html,/<option value="خدمات عامة"/);
 assert.match(html,/<option value="مديرية الخدمات العامة"/);
 assert.deepEqual(structuredClone(ui.state.settings),settings);
 assert.equal(ui.calls.filter(x=>x.method==='PUT').length,0);
});


test('page navigation restores its own scroll and repeated clicks preserve the current page',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<20;i++)await Promise.resolve();
 ui.navigate('complaints');ui.window.scrollY=480;
 ui.navigate('reports');assert.equal(ui.window.scrollY,0);ui.window.scrollY=120;
 ui.navigate('complaints');assert.equal(ui.window.scrollY,480);
 const count=ui.historyEntries.length,html=ui.node('#content').innerHTML;
 ui.navigate('complaints');assert.equal(ui.historyEntries.length,count);assert.equal(ui.node('#content').innerHTML,html);assert.equal(ui.window.scrollY,480);
 ui.location.hash='#reports';ui.windowEvents.get('popstate')();assert.equal(ui.window.scrollY,120);
});


test('recovered referral and reply entry actions open their selection forms',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.click('new-referral');assert.match(ui.node('#modalRoot').innerHTML,/refComplaint/);
 ui.click('new-reply');assert.match(ui.node('#modalRoot').innerHTML,/replyComplaint/);
});
test('account creation is unavailable and confirmation requests retain CSRF',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.node('#newLocalUsername').value='assistant-two';ui.node('#newLocalPassword').value='Synthetic-password-2026';ui.node('#newLocalRole').value='staff';
 ui.click('create-local-user');for(let i=0;i<35;i++)await Promise.resolve();
 let request=ui.calls.find(c=>c.url==='/api/users'&&c.method==='POST');assert.equal(request,undefined);
 ui.node('#approvalReason').value='طلب حفظ الشكوى في الأرشيف';
 ui.click('submit-approval','SY-2026-10001',{kind:'complaint_archive',target:'SY-2026-10001'});
 for(let i=0;i<35;i++)await Promise.resolve();
 request=ui.calls.find(c=>c.url==='/api/approvals'&&c.method==='POST');assert.ok(request);assert.equal(JSON.parse(request.body).kind,'complaint_archive');assert.equal(request.headers['X-CSRF-Token'],'token-from-session');
});
test('login submits a supplied second factor code to the existing authentication endpoint',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.node('#loginUsername').value='admin';ui.node('#loginPassword').value='Synthetic-password-2026';ui.node('#loginCode').value='123456';
 ui.node('#loginPassword').type='text';
 await ui.events.get('#loginForm:submit')({target:{id:'loginForm'},preventDefault(){}});
 const request=ui.calls.find(c=>c.url==='/api/auth/login'&&c.method==='POST');assert.ok(request);assert.equal(JSON.parse(request.body).code,'123456');
 assert.equal(ui.node('#loginPassword').value,'');assert.equal(ui.node('#loginPassword').type,'password');
});

test('login password visibility toggle is reversible and exposes its state to assistive technology',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const input=ui.node('#loginPassword'),toggle=ui.node('#loginPasswordToggle'),attributes={};
 input.type='password';toggle.setAttribute=(name,value)=>{attributes[name]=String(value);};toggle.getAttribute=name=>attributes[name]??null;
 const activate=ui.events.get('#loginPasswordToggle:click');assert.equal(typeof activate,'function');
 activate({preventDefault(){}});assert.equal(input.type,'text');assert.equal(toggle.getAttribute('aria-pressed'),'true');assert.equal(toggle.getAttribute('aria-label'),'إخفاء كلمة المرور');
 activate({preventDefault(){}});assert.equal(input.type,'password');assert.equal(toggle.getAttribute('aria-pressed'),'false');assert.equal(toggle.getAttribute('aria-label'),'إظهار كلمة المرور');
});


test('first contact date can be edited and the owner deletes with one confirmation',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.click('edit-complaint','SY-2026-10001');assert.match(ui.node('#modalRoot').innerHTML,/editFirstContactDate/);
 const values={editName:'اسم اختباري',editPhone:'0912345678',editProvince:'دمشق',editCategory:'استفسار',editEntity:'جهة',editSummary:'موضوع',editDetails:'تفاصيل',editFirstContactDate:'2026-10-19'};
 for(const [key,value]of Object.entries(values))ui.node('#'+key).value=value;
 ui.click('save-complaint-edit','SY-2026-10001');for(let i=0;i<40;i++)await Promise.resolve();
 const request=ui.calls.find(c=>c.url==='/api/complaints/SY-2026-10001'&&c.method==='PATCH');assert.ok(request);assert.equal(JSON.parse(request.body).firstContactDate,'2026-10-19');
 ui.click('request-complaint-delete','SY-2026-10001');assert.match(ui.node('#modalRoot').innerHTML,/ownerDeleteReason/);
 assert.equal(ui.calls.filter(c=>c.method==='DELETE').length,0);
 ui.node('#ownerDeleteReason').value='أرشفة سجل اختباري';
 await ui.click('confirm-owner-delete','SY-2026-10001');
 const deletion=ui.calls.find(c=>c.method==='DELETE');assert.ok(deletion);assert.equal(JSON.parse(deletion.body).reason,'أرشفة سجل اختباري');assert.equal(deletion.headers['X-CSRF-Token'],'token-from-session');
});


test('individual PDF and Word actions download the chosen complaint through authenticated export routes',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 for(const action of ['export-complaint-pdf','export-complaint-word']){ui.click(action,'SY-2026-10001');for(let i=0;i<50;i++)await Promise.resolve();}
 for(const format of ['pdf','docx'])assert.ok(ui.calls.some(c=>c.url==='/api/export/'+format+'/SY-2026-10001'&&c.method==='GET'));
 assert.deepEqual(ui.downloads,['شكوى-SY-2026-10001.pdf','شكوى-SY-2026-10001.docx']);
});


test('registry keeps primary actions compact and exposes secondary actions by permission',async()=>{
 for(const role of ['admin','reviewer']){
  const ui=createFakeBrowser(role);for(let i=0;i<25;i++)await Promise.resolve();
  ui.navigate('complaints');const html=ui.node('#content').innerHTML;
  assert.match(html,/data-action="complaint-more"/);
  assert.match(html,/data-action="print-complaint-cover"/);
  assert.doesNotMatch(html,/data-action="(?:copy-complaint|request-complaint-delete|export-complaint-pdf|export-complaint-word)"/);
  ui.click('complaint-more','SY-2026-10001');const actions=ui.node('#modalRoot').innerHTML;
  assert.match(actions,/data-action="print-complaint-cover"/);
  if(role==='admin'){
   assert.match(actions,/data-action="export-complaint-pdf"/);assert.match(actions,/data-action="request-complaint-delete"/);
  }else{
   assert.doesNotMatch(html,/data-action="edit-complaint"/);
   assert.doesNotMatch(actions,/data-action="(?:export-complaint-pdf|export-complaint-word|request-complaint-delete|copy-complaint)"/);
  }
 }
});


test('complaint printing writes an escaped A4 cover and uses a callable load handler under CSP',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 let html='',printed=false,opened;
 const popup={opener:{},document:{write:markup=>{html=markup;},close(){}} ,print(){printed=true;}};
 ui.window.open=(...args)=>{opened=args;return popup;};
 ui.state.complaints[0].summary='<script>unsafe</script>';
 await ui.click('print-complaint-cover','SY-2026-10001');
 assert.equal(opened[1],'_blank');assert.equal(popup.opener,null);
 assert.match(html,/@page\{size:A4/);assert.match(html,/&lt;script&gt;unsafe&lt;\/script&gt;/);
 assert.doesNotMatch(html,/<script>/);assert.equal(typeof popup.onload,'function');
 popup.onload();assert.equal(printed,true);
});

test('quick intake validates inline only on save and keeps optional metadata collapsed', async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.click('new-complaint');ui.click('intake-pick-type',undefined,{type:'complaint'});
 const markup=ui.node('#modalRoot').innerHTML;
 assert.doesNotMatch(markup,/risk-note|role="alert"|تنبيه تكرار|سيُنشأ رقم/);

 await ui.click('save-complaint');
 assert.equal(ui.node('#cSummaryError').hidden,false);
 assert.match(ui.node('#modalRoot').innerHTML,/id="cSummary"/);
 assert.match(ui.node('#modalRoot').innerHTML,/<details class="intake-additional" id="intakeAdditional">/);
 assert.equal(ui.calls.filter(c=>c.url==='/api/complaints'&&c.method==='POST').length,0);
 ui.node('#cSummary').value='بلاغ للاختبار';
 ui.node('#cPhone').value='0912345678';
 ui.events.get('input')({target:ui.node('#cPhone')});
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/تنبيه تكرار|field-dup-warn|role="alert"/);
 assert.doesNotMatch(ui.node('#toastRegion').innerHTML,/مكرر|تكرار/);
});

test('inquiry review keeps contact details and saves optional fields without an immediate completion alert', async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.click('new-complaint');ui.click('intake-pick-type',undefined,{type:'inquiry'});
 ui.node('#cSummary').value='استفسار عن المعاملة';
 ui.node('#cName').value='متصل للاختبار';ui.node('#cPhone').value='0912345678';ui.node('#cFirstContactDate').value='2026-11-10';
 let review=ui.node('#modalRoot').innerHTML;
 assert.match(review,/data-action="save-complaint">حفظ السجل<\/button>/);
 assert.equal(ui.node('#cName').value,'متصل للاختبار');
 assert.equal(ui.node('#cFirstContactDate').value,'2026-11-10');
 ui.click('intake-related');
 assert.match(ui.node('#duplicateMount').innerHTML,/SY-2026-10001/);
 assert.doesNotMatch(ui.node('#duplicateMount').innerHTML,/role="alert"|risk-note|تنبيه/);
 await ui.click('save-complaint');for(let i=0;i<40;i++)await Promise.resolve();
 const request=ui.calls.find(c=>c.url==='/api/complaints'&&c.method==='POST');
 const body=JSON.parse(request.body);
 assert.equal(body.recordType,'inquiry');assert.equal(body.name,'متصل للاختبار');assert.equal(body.firstContactDate,'2026-11-10');
 assert.equal(body.details,'');assert.equal(ui.state.notifications.some(n=>n.title==='استكمال بيانات مطلوب'),false);
});

test('record view uses inquiry labels, escapes long text, and renders the subject only once',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const c=ui.state.complaints[0];c.recordType='inquiry';c.summary='عنوان وحيد <script>test</script>';c.details='السطر الأول\nالسطر الثاني <img src=x>';
 ui.click('detail',c.id);const html=ui.node('#content').innerHTML;
 assert.match(html,/ملف الاستفسار/);assert.match(html,/اسم المتصل/);
 assert.equal((html.match(/عنوان وحيد/g)||[]).length,1);
 assert.match(html,/السطر الأول\nالسطر الثاني &lt;img src=x&gt;/);
 assert.doesNotMatch(html,/<script>test|<img src=x>/);
 assert.match(html,/class="ticket-id" dir="ltr"/);
 for(const id of ['complaint-summary','complaint-attachments','complaint-notes'])
  assert.equal((html.match(new RegExp('id="'+id+'"','g'))||[]).length,1);
});

test('operator can approve their own reviewed reply',async()=>{
 const own=createFakeBrowser('admin',{status:'review',text:'رد للاختبار',authorId:'u1'});
 const independent=createFakeBrowser('admin',{status:'review',text:'رد للاختبار',authorId:'another'});
 for(let i=0;i<25;i++)await Promise.resolve();
 own.navigate('replies');independent.navigate('replies');
 assert.match(own.node('#content').innerHTML,/data-action="reply-approve"/);
 assert.match(independent.node('#content').innerHTML,/data-action="reply-approve"/);
});

test('Enter submits quick intake without inline handlers or page reloads',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.click('new-complaint');ui.click('intake-pick-type',undefined,{type:'complaint'});
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/onsubmit=/);
 ui.node('#cSummary').value='متابعة من لوحة المفاتيح';let prevented=false;
 ui.events.get('submit')({target:{id:'newComplaintForm'},preventDefault(){prevented=true;}});
 assert.equal(prevented,true);assert.match(ui.node('#modalRoot').innerHTML,/id="cProvince"/);
});

test('reopening a closed record exposes the same required reason control as closing',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../ui/core/format.js'),'utf8');
 const start=source.indexOf('function updateReasonSheet()'),end=source.indexOf('function scrollComplaintSection',start);
 const wrapper={hidden:true},reason={closest:()=>wrapper},select={value:'in_progress'},record={id:'A',status:'closed'};
 const update=vm.runInNewContext(source.slice(start,end)+';updateReasonSheet',{$:s=>s==='#statusReason'?reason:select,db:{complaints:[record]},currentId:'A'});
 update();assert.equal(reason.required,true);assert.equal(wrapper.hidden,false);
 record.status='new';update();assert.equal(reason.required,false);assert.equal(wrapper.hidden,true);
 select.value='cancelled';update();assert.equal(reason.required,true);assert.equal(wrapper.hidden,false);
});

test('quick save persists one record and offers a fresh form or the saved record',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.click('new-complaint');ui.click('intake-pick-type',undefined,{type:'complaint'});
 ui.node('#cSummary').value='سجل للحفظ المتتابع';
 assert.match(ui.node('#modalRoot').innerHTML,/data-action="save-and-new"/);
 const first=ui.click('save-complaint');const second=ui.click('save-complaint');await Promise.all([first,second]);
 for(let i=0;i<40;i++)await Promise.resolve();
 assert.equal(ui.calls.filter(c=>c.url==='/api/complaints'&&c.method==='POST').length,1);
 assert.match(ui.node('#modalRoot').innerHTML,/data-action="intake-new"/);
 assert.match(ui.node('#modalRoot').innerHTML,/data-action="intake-view"/);
 ui.click('intake-new');
 assert.match(ui.node('#modalRoot').innerHTML,/id="cName"/);
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/سجل للحفظ المتتابع/);
});

test('saved filters are visible and isolated between authenticated accounts',async()=>{
 const shared=new Map([['complaints_saved_filters_v1:u1',JSON.stringify([{name:'مرشح الحساب الأول',filters:{}}])]]);
 const owner=createFakeBrowser('admin',null,'u1',shared),other=createFakeBrowser('admin',null,'u2',shared);
 for(let i=0;i<30;i++)await Promise.resolve();owner.goto('complaints');other.goto('complaints');
 assert.match(owner.node('#content').innerHTML,/مرشح الحساب الأول/);assert.doesNotMatch(other.node('#content').innerHTML,/مرشح الحساب الأول/);
});
test('record overview uses the newest event and hides timeline filters without deleting history',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const c=ui.state.complaints[0];c.timeline=[{event:'إجراء حديث',by:'admin',at:'2026-11-10T10:00:00Z'},{event:'إجراء قديم',by:'staff',at:'2026-11-09T10:00:00Z'}];
 ui.click('detail',c.id);assert.match(ui.node('#content').innerHTML,/<dt>آخر إجراء<\/dt><dd>إجراء حديث/);
 assert.doesNotMatch(ui.node('#content').innerHTML,/id="complaint-timeline"|data-timeline-filter/);
 assert.equal(c.timeline.length,2);assert.equal(c.timeline[1].event,'إجراء قديم');
 assert.equal(ui.calls.filter(call=>call.method==='PUT'||call.method==='DELETE').length,0);
});

test('single operator UI exposes no assignment, collaborators or employee management controls',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const forbidden=/assignOwner|coAssistants|newLocalUsername|bulk-assign|col-owner|reportOwner|إسناد المسؤول|المسؤول الرئيسي|المساعدون المشاركون/;
 for(const page of ['dashboard','complaints','replies','reports','settings']){ui.goto(page);assert.doesNotMatch(ui.node('#content').innerHTML,forbidden,page);}
 ui.click('detail','SY-2026-10001');assert.doesNotMatch(ui.node('#content').innerHTML,forbidden);
 ui.click('new-complaint');ui.click('intake-pick-type',undefined,{type:'complaint'});ui.node('#cSummary').value='سجل فردي';
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,forbidden);
 await ui.click('save-complaint');for(let i=0;i<35;i++)await Promise.resolve();
 const body=JSON.parse(ui.calls.find(c=>c.url==='/api/complaints'&&c.method==='POST').body);assert.equal(Object.hasOwn(body,'owner'),false);assert.equal(Object.hasOwn(body,'coAssistants'),false);
 assert.equal(ui.calls.some(c=>/\/api\/(users|assignees)/.test(c.url)),false);
});


test('quick intake exposes basic fields, clear save actions, local suggestions and automatic date',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.state.complaints.push({...ui.state.complaints[0],id:'hint-only',name:'<img onerror=x>',entity:'<unsafe>',category:'متكرر'});
 await ui.click('new-complaint');const html=ui.node('#modalRoot').innerHTML;
 const basics=['cSummary','cName','cPhone','cSource','cFirstContactDate','cDetails'].map(id=>html.indexOf('id="'+id+'"'));
 assert.ok(basics.every((n,i)=>n>=0&&(i===0||n>basics[i-1])));
 assert.ok(basics.at(-1)<html.indexOf('id="intakeAdditional"'));
 for(const id of ['cEntity','cCategory','cProvince','cNature','cPriority','intakeAttachmentsMount'])
  assert.ok(html.indexOf('id="'+id+'"')>html.indexOf('id="intakeAdditional"'),id+' belongs in additional details');
 assert.match(html,/اترك الاسم فارغًا عند عدم معرفته\./);
 assert.match(html,/<details class="intake-additional" id="intakeAdditional">/);
 assert.match(html,/عناوين جاهزة/);assert.match(html,/تفضيلات الإدخال/);
 assert.match(html,/list="intakeNames"/);assert.match(html,/&lt;img onerror=x&gt;/);assert.doesNotMatch(html,/<img/);
 assert.match(html,/id="cFirstContactDate"[^>]*value="\d{4}-\d{2}-\d{2}"/);
 assert.equal((html.match(/data-action="save-complaint"/g)||[]).length,1);
 assert.doesNotMatch(html,/intake-next|cOwner/);
});

test('quick intake keeps a draft across close and navigation and restores it without overwriting it',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 await ui.click('new-complaint');ui.node('#cName').value='اسم محفوظ';ui.node('#cPhone').value='0912345678';ui.node('#cSummary').value='مسودة لا تضيع';
 ui.events.get('input')({target:ui.node('#cSummary')});await ui.click('close-modal');
 const key='complaints-draft-v1:u1';assert.equal(JSON.parse(ui.localStorage.get(key)).cSummary,'مسودة لا تضيع');
 ui.node('#cName').value='';ui.node('#cSummary').value='';ui.node('#cPhone').value='';await ui.click('new-complaint');
 assert.doesNotMatch(ui.node('#duplicateMount').innerHTML,/استعادة المسودة/);
 ui.node('#cPhone').value='0912345679';ui.events.get('input')({target:ui.node('#cPhone')});
 assert.doesNotMatch(ui.node('#duplicateMount').innerHTML,/استعادة المسودة/);
 ui.node('#cPhone').value='0912345678';ui.events.get('input')({target:ui.node('#cPhone')});
 assert.match(ui.node('#duplicateMount').innerHTML,/استعادة المسودة/);
 await ui.click('restore-draft');assert.equal(ui.node('#cSummary').value,'مسودة لا تضيع');
 assert.equal(JSON.parse(ui.localStorage.get(key)).cSummary,'مسودة لا تضيع');
 ui.node('#cDetails').value='تعديل قبل الانتقال';ui.goto('reports');
 assert.equal(JSON.parse(ui.localStorage.get(key)).cDetails,'تعديل قبل الانتقال');
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/id="newComplaintForm"/);
});

test('invalid phone is explained inline; an existing Arabic-digit phone remains eligible for saving',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 await ui.click('new-complaint');ui.node('#cSummary').value='حفظ دون منع التكرار';ui.node('#cPhone').value='wrong-phone';
 await ui.click('save-complaint');assert.equal(ui.node('#cPhoneError').hidden,false);
 assert.equal(ui.calls.filter(c=>c.url==='/api/complaints'&&c.method==='POST').length,0);
 ui.node('#cPhone').value='٠٩١٢٣٤٥٦٧٨';ui.events.get('input')({target:ui.node('#cPhone')});assert.equal(ui.node('#cPhoneError').hidden,true);
 await ui.click('intake-related');assert.match(ui.node('#duplicateMount').innerHTML,/سجل سابق/);
 await ui.click('save-complaint');for(let i=0;i<35;i++)await Promise.resolve();
 const saved=ui.calls.find(c=>c.url==='/api/complaints'&&c.method==='POST');assert.equal(JSON.parse(saved.body).phone,'0912345678');
 assert.match(ui.node('#modalRoot').innerHTML,/SY-2026-10002/);
});


test('anonymous quick intake saves a complete numbered record with optional metadata',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 await ui.click('new-complaint');ui.node('#cSummary').value='بلاغ مجهول مفهوم';
 await ui.click('save-complaint');for(let i=0;i<35;i++)await Promise.resolve();
 const body=JSON.parse(ui.calls.find(c=>c.url==='/api/complaints'&&c.method==='POST').body);
 assert.equal(body.name,'');assert.equal(body.phone,'');assert.equal(body.entity,'');
 assert.equal(body.category,'غير مصنفة');assert.equal(body.province,'غير محددة');
 assert.equal(body.priority,'normal');assert.equal(body.source,'phone');assert.equal(body.asDraft,false);
 const saved=ui.state.complaints.at(-1);assert.equal(saved.status,'new');
 assert.match(ui.node('#modalRoot').innerHTML,/تم فتح السجل/);
 assert.match(ui.node('#modalRoot').innerHTML,/فتح السجل/);
 assert.match(ui.node('#modalRoot').innerHTML,/SY-2026-10002/);
});

test('known metadata opens an anonymous record without requiring optional contact or long details',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 await ui.click('new-complaint');
 ui.node('#cSummary').value='سجل بلا معلومات شخصية';ui.node('#cEntity').value='جهة معروفة';
 ui.node('#cCategory').value='خدمات';ui.node('#cProvince').value='دمشق';
 ui.events.get('input')({target:ui.node('#cEntity')});
 assert.match(ui.node('#modalRoot').innerHTML,/data-action="save-complaint">حفظ السجل<\/button>/);
 await ui.click('save-complaint');for(let i=0;i<35;i++)await Promise.resolve();
 const body=JSON.parse(ui.calls.find(c=>c.url==='/api/complaints'&&c.method==='POST').body);
 assert.equal(body.asDraft,false);assert.equal(body.name,'');assert.equal(body.details,'');
 assert.match(ui.node('#modalRoot').innerHTML,/تم فتح السجل/);
});


test('completion preview edits the existing draft and keeps missing filters in sync with the count',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const base=ui.state.complaints[0];
 Object.assign(base,{name:'',phone:'',status:'draft',summary:'مسودة بانتظار الاستكمال',category:'غير مصنفة'});
 await ui.goto('reports');await ui.goto('dashboard');
 assert.match(ui.node('#content').innerHTML,/استكمال المسودة/);
 await ui.click('complete-draft',base.id);
 assert.match(ui.node('#modalRoot').innerHTML,/استكمال المسودة/);
 assert.match(ui.node('#modalRoot').innerHTML,/id="editComplaintForm"/);
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/id="newComplaintForm"/);
 await ui.click('close-modal');await ui.click('filter-record-type',undefined,{value:'complaint'});
 ui.node('#dateFrom').value='2099-01-01';await ui.events.get('change')({target:ui.node('#dateFrom')});
 await ui.goto('dashboard');await ui.click('filter-missing');
 assert.match(ui.node('#content').innerHTML,/1 نتيجة|<strong>1<\/strong> نتيجة/);
 assert.match(ui.node('#content').innerHTML,/لاستكمال المتابعة: الموضوع/);
 assert.match(ui.node('#content').innerHTML,/SY-2026-10001/);
 assert.equal(ui.calls.filter(c=>c.url==='/api/complaints'&&c.method==='POST').length,0);
});

test('reviewer completion preview exposes missing fields and view without edit controls',async()=>{
 const ui=createFakeBrowser('reviewer');for(let i=0;i<25;i++)await Promise.resolve();
 ui.state.complaints[0].summary='';
 await ui.goto('reports');await ui.goto('dashboard');
 const preview=ui.node('#content').innerHTML.split('<section class="completion-card"')[1].split('</section>')[0];
 assert.match(preview,/لاستكمال المتابعة: الموضوع/);
 assert.match(preview,/فتح السجل/);
 assert.doesNotMatch(preview,/data-action="edit-complaint"|data-action="complete-draft"/);
 await ui.click('complete-draft',ui.state.complaints[0].id);
 assert.doesNotMatch(ui.node('#modalRoot').innerHTML,/id="editComplaintForm"/);
});

test('work queues clear unrelated filters and show only matching open records',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();
 const base=ui.state.complaints[0];
 ui.state.settings.slaApproved=true;
 base.status='in_progress';base.due='2020-01-01T00:00:00Z';
 ui.state.complaints.push({...base,id:'SY-2026-10002',status:'closed'});
 ui.state.complaints.push({...base,id:'SY-2026-10003',due:'2099-01-01T00:00:00Z'});
 ui.goto('complaints');
 ui.events.get('change')({target:{id:'dateFrom',value:'2099-01-01',classList:{contains:()=>false}}});
 ui.click('filter-record-type',undefined,{value:'inquiry'});
 assert.match(ui.node('#content').innerHTML,/data-action="filter-late"/);
 ui.click('filter-late');
 const html=ui.node('#content').innerHTML;
 assert.equal(ui.location.hash,'#complaints');assert.match(html,/SY-2026-10001/);assert.doesNotMatch(html,/SY-2026-10002|SY-2026-10003/);
 assert.match(html,/data-filter-key="queue"/);assert.doesNotMatch(html,/2099-01-01/);
 ui.click('remove-registry-filter',undefined,{filterKey:'queue'});
 assert.match(ui.node('#content').innerHTML,/SY-2026-10003/);
});

test('registry filters financial complaints by amount and marks record types in both layouts',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();
 const base=ui.state.complaints[0];
 Object.assign(base,{category:'شكوى مادية',amount:20.5});
 ui.state.complaints.push(
  {...base,id:'FIN-LOW',category:'شكوى مالية',amount:0},
  {...base,id:'FIN-OLD',amount:undefined},
  {...base,id:'CONTACT-OLD',category:'تواصل عام',amount:undefined},
  {...base,id:'INQUIRY-FIN',recordType:'inquiry'}
 );
 ui.goto('complaints');
 const html=()=>ui.node('#content').innerHTML;
 assert.match(html(),/class="pill record-type-mark" data-record-type="contact">تواصل/);
 assert.match(html(),/class="pill record-type-mark" data-record-type="inquiry">استفسار/);
 await ui.click('filter-record-type',undefined,{value:'financial'});
 assert.match(html(),/data-id="FIN-OLD"/);
 assert.doesNotMatch(html(),/data-id="CONTACT-OLD"|data-id="INQUIRY-FIN"/);
 ui.events.get('submit')({preventDefault(){},target:{id:'registryAmountForm',elements:{
  registryAmountFrom:{value:'٠'},registryAmountTo:{value:'٢٠٫٥'},registryAmountOrder:{value:'asc'}
 }}});
 assert.doesNotMatch(html(),/data-id="FIN-OLD"/);
 assert.ok(html().indexOf('data-id="FIN-LOW"')<html().indexOf('data-id="'+base.id+'"'));
 await ui.click('registry-layout',undefined,{layout:'cards'});
 assert.match(html(),/class="pill record-type-mark" data-record-type="complaint">شكوى/);
 assert.match(html(),/المبلغ 20.5/);
 await ui.click('clear-filters');
 assert.match(html(),/data-id="CONTACT-OLD"/);
});

test('active filter chips escape text and removing one preserves the other filters',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();ui.goto('complaints');
 ui.events.get('change')({target:{id:'categoryFilter',value:'<img src=x>',classList:{contains:()=>false}}});
 ui.events.get('change')({target:{id:'priorityFilter',value:'urgent',classList:{contains:()=>false}}});
 assert.match(ui.node('#content').innerHTML,/&lt;img/);assert.doesNotMatch(ui.node('#content').innerHTML,/<img src=x>/);
 ui.click('remove-registry-filter',undefined,{filterKey:'priority'});
 assert.match(ui.node('#content').innerHTML,/data-filter-key="category"/);assert.doesNotMatch(ui.node('#content').innerHTML,/data-filter-key="priority"/);
});

test('next-step guidance offers incomplete editing and separates closed records and internal notes',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();const c=ui.state.complaints[0];
 c.name='';c.summary='';ui.click('detail',c.id);
 assert.match(ui.node('#content').innerHTML,/استكمال الآن/);
 ui.click('edit-complaint',c.id);assert.match(ui.node('#modalRoot').innerHTML,/id="editComplaintForm"/);
 ui.click('close-modal');c.status='closed';ui.click('detail',c.id);
 assert.doesNotMatch(ui.node('#content').innerHTML,/استكمال الآن/);
 assert.match(ui.node('#content').innerHTML,/خاصة — لا تُرسل للمشتكي/);
});

test('returning from a complaint preserves registry pagination and visible result count',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<30;i++)await Promise.resolve();
 const base=ui.state.complaints[0];
 for(let i=2;i<=65;i++)ui.state.complaints.push({...base,id:'PAGE-'+String(i).padStart(3,'0')});
 ui.goto('complaints');ui.click('registry-next');
 assert.match(ui.node('#content').innerHTML,/صفحة 2 \/ 2/);
 ui.click('detail','PAGE-060');ui.click('detail-back');
 assert.match(ui.node('#content').innerHTML,/صفحة 2 \/ 2/);assert.match(ui.node('#content').innerHTML,/65/);
});

test('owner can add, edit and remove registration options through settings', async () => {
 const ui=createFakeBrowser();
 for(let i=0;i<24;i++)await Promise.resolve();
 await ui.navigate('settings');
 assert.match(ui.node('#content').innerHTML,/خيارات تسجيل السجل/);
 await ui.click('add-setting',undefined,{type:'categories'});
 ui.node('#settingValue').value='تصنيف للاختبار';
 await ui.click('save-setting',undefined,{type:'categories',mode:'create'});
 assert.ok(ui.state.settings.categories.includes('تصنيف للاختبار'));
 await ui.click('edit-setting',undefined,{type:'categories',value:'تصنيف للاختبار'});
 ui.node('action-save-setting').disabled=false;
 ui.node('#settingValue').value='تصنيف معدل';
 await ui.click('save-setting',undefined,{type:'categories',mode:'edit',original:'تصنيف للاختبار'});
 assert.ok(ui.state.settings.categories.includes('تصنيف معدل'));
 const deletion=ui.click('delete-setting',undefined,{type:'categories',value:'تصنيف معدل'});
 for(let i=0;i<6;i++)await Promise.resolve();
 await ui.click('confirm-dialog-ok');
 await deletion;
 assert.ok(!ui.state.settings.categories.includes('تصنيف معدل'));
 assert.equal(ui.calls.filter(call=>call.url==='/api/settings' && call.method==='PUT').length,3);
});

test('review timer and reminder are accessible from the record and its action menu', async () => {
 const ui=createFakeBrowser();
 for(let i=0;i<24;i++)await Promise.resolve();
 const id='SY-2026-10001';
 await ui.click('detail',id);
 assert.match(ui.node('#content').innerHTML,/id="recordReviewTimer"/);
 await ui.click('complaint-more',id);
 const actions=ui.node('#modalRoot').innerHTML;
 for(const action of ['new-complaint','edit-complaint','set-reminder','intake-settings','request-complaint-delete'])
   assert.match(actions,new RegExp('data-action="'+action+'"'));
 await ui.click('set-reminder',id);
 assert.match(ui.node('#modalRoot').innerHTML,/موعد مراجعة وتذكير/);
 ui.node('#alarmTime').value=new Date(Date.now()+60*60000).toISOString();
 ui.node('#alarmNote').value='مراجعة السجل';
 await ui.click('save-reminder',id);
 const saved=ui.calls.find(call=>call.url==='/api/complaints/'+id+'/reminders'&&call.method==='POST');
 assert.equal(JSON.parse(saved.body).note,'مراجعة السجل');
});


test('owner attachment archive uses delegated action and authenticated DELETE only after confirmation',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 const id='SY-2026-10001', file=id+'_12345678-1234-1234-1234-123456789abc.pdf';
 await ui.click('owner-attachment-delete',id,{file});
 assert.match(ui.node('#modalRoot').innerHTML,/attachmentDeleteReason/);
 assert.equal(ui.calls.filter(c=>c.method==='DELETE').length,0);
 ui.node('#attachmentDeleteReason').value='أرشفة مرفق اختباري';
 await ui.click('confirm-attachment-delete',id,{file});
 const req=ui.calls.find(c=>c.url==='/api/attachments/'+encodeURIComponent(file)&&c.method==='DELETE');
 assert.ok(req);assert.equal(req.headers['X-CSRF-Token'],'token-from-session');
 assert.equal(JSON.parse(req.body).reason,'أرشفة مرفق اختباري');
 const reviewer=createFakeBrowser('reviewer');for(let i=0;i<25;i++)await Promise.resolve();
 await reviewer.click('owner-attachment-delete',id,{file});
 assert.doesNotMatch(reviewer.node('#modalRoot').innerHTML,/attachmentDeleteReason/);
 await reviewer.click('confirm-attachment-delete',id,{file});
 assert.equal(reviewer.calls.filter(c=>c.method==='DELETE').length,0);
});


test('packaged smoke routes use visible registry controls without requiring hidden navigation',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 ui.goto('complaints');
 const html=ui.node('#content').innerHTML;
 assert.doesNotMatch(html,/data-queue="waiting-referrals"|data-goto="replies"|value="awaiting_reply"|value="awaiting_approval"/);
 assert.match(html,/data-action="filter-late"/);
 assert.match(html,/value="in_progress"/);
 ui.click('detail','SY-2026-10001');
 assert.doesNotMatch(ui.node('#content').innerHTML,/complaint-referrals|data-action="referral-create"|data-action="survey"|glass-steps/);
 assert.match(ui.node('#content').innerHTML,/data-action="edit-complaint"/);
});

 test('simplified owner workspace removes redundant panels but retains editing',async()=>{const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();ui.goto('dashboard');assert.doesNotMatch(ui.node('#content').innerHTML,/أولوية المتابعة/);ui.click('detail','SY-2026-10001');const html=ui.node('#content').innerHTML;assert.doesNotMatch(html,/إجراءات الحالة|<h3>سجل الإجراءات|تأكيد الإجراءات|ردود الإحالات|class="floating-actions"/);assert.match(html,/data-action="edit-complaint"/);ui.click('edit-complaint','SY-2026-10001');assert.match(ui.node('#modalRoot').innerHTML,/حفظ التعديلات/);});


test('intake coalesces typing, delays record lookup and flushes on close',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();
 await ui.click('new-complaint');const key='complaints-draft-v1:u1';
 for(const value of ['أ','أب','أبج']){ui.node('#cSummary').value=value;ui.events.get('input')({target:ui.node('#cSummary')});}
 assert.equal(ui.localStorage.has(key),false);
 ui.runIntakeTimers(350);assert.equal(JSON.parse(ui.localStorage.get(key)).cSummary,'أبج');
 ui.node('#cPhone').value='0912345678';ui.events.get('input')({target:ui.node('#cPhone')});
 assert.doesNotMatch(ui.node('#duplicateMount').innerHTML,/سجل سابق/);
 ui.runIntakeTimers(220);assert.match(ui.node('#duplicateMount').innerHTML,/سجل سابق/);
 ui.node('#cPhone').value='';ui.events.get('input')({target:ui.node('#cPhone')});
 assert.doesNotMatch(ui.node('#duplicateMount').innerHTML,/سجل سابق/);
 ui.node('#cSummary').value='قبل الإغلاق';ui.events.get('input')({target:ui.node('#cSummary')});
 await ui.click('close-modal');assert.equal(JSON.parse(ui.localStorage.get(key)).cSummary,'قبل الإغلاق');
 ui.runIntakeTimers(350);assert.equal(JSON.parse(ui.localStorage.get(key)).cSummary,'قبل الإغلاق');
});


test('registry keeps secondary filters and presets inside a collapsed panel',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();ui.goto('complaints');
 const html=ui.node('#content').innerHTML;
 const panel=html.indexOf('id="registryAdvanced"');const end=html.indexOf('</details>',panel);
 assert.ok(panel>=0&&end>panel);assert.doesNotMatch(html.slice(panel,html.indexOf('>',panel)),/\bopen\b/);
 for(const id of ['statusFilter','priorityFilter','categoryFilter','natureFilter','dateFrom','dateTo'])assert.ok(html.indexOf('id="'+id+'"')>panel&&html.indexOf('id="'+id+'"')<end,id);
 assert.ok(html.indexOf('saved-filters-bar')>panel&&html.indexOf('saved-filters-bar')<end);
 assert.doesNotMatch(html,/لا يوجد بعد|data-action="urgent-no-reply"/);assert.match(html,/data-action="global-search"/);
});


test('dashboard groups the daily overview and centralizes its main actions',async()=>{
 const ui=createFakeBrowser();for(let i=0;i<25;i++)await Promise.resolve();ui.goto('dashboard');
 const html=ui.node('#content').innerHTML;
 assert.match(html,/dashboard-overview-grid/);assert.match(html,/id="workdayMount"/);assert.match(html,/id="workdayBackupMount"/);assert.match(html,/dashboard-brief-card/);
 const header=html.slice(0,html.indexOf('dashboard-overview-grid'));
 assert.match(header,/data-action="new-complaint"/);assert.match(header,/data-action="refresh-workday"/);assert.match(header,/النسخ والاستعادة/);
 assert.equal((html.match(/data-action="refresh-workday"/g)||[]).length,1);
});
