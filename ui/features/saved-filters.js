/** Saved registry filter presets (local to this browser user). */
const SAVED_FILTERS_KEY = 'complaints_saved_filters_v1';
function savedFilterKey(){return authenticatedUser?.id?SAVED_FILTERS_KEY+':'+encodeURIComponent(authenticatedUser.id):null;}

function loadSavedFilterPresets(){
  try{
    const key=savedFilterKey();if(!key)return [];
    const raw = localStorage.getItem(key);
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.slice(0, 12) : [];
  }catch(_){ return []; }
}

function storeSavedFilterPresets(list){
  const key=savedFilterKey();if(!key)return false;
  try{ localStorage.setItem(key, JSON.stringify(list.slice(0, 12)));return true; }catch(_){return false;}
}

function currentRegistryFilterSnapshot(){
  return {
    searchText: typeof searchText === 'string' ? searchText : '',
    statusFilter: typeof statusFilter !== 'undefined' ? statusFilter : 'all',
    priorityFilter: typeof priorityFilter !== 'undefined' ? priorityFilter : 'all',
    categoryFilter: typeof categoryFilter !== 'undefined' ? categoryFilter : 'all',
    natureFilter: typeof natureFilter !== 'undefined' ? natureFilter : 'all',
    recordTypeFilter: typeof recordTypeFilter !== 'undefined' ? recordTypeFilter : 'all',
    financialOnly, amountFrom, amountTo, amountOrder,
    quickView: typeof quickView !== 'undefined' ? quickView : 'all',
    dateTypeFilter: typeof dateTypeFilter !== 'undefined' ? dateTypeFilter : 'created',
    dateFrom: typeof dateFrom !== 'undefined' ? dateFrom : '',
    dateTo: typeof dateTo !== 'undefined' ? dateTo : ''
  };
}

function applyRegistryFilterSnapshot(snap){
  if(!snap || typeof snap !== 'object') return;
  if(typeof searchText !== 'undefined') searchText = String(snap.searchText || '');
  if(typeof statusFilter !== 'undefined') statusFilter = snap.statusFilter || 'all';
  if(typeof priorityFilter !== 'undefined') priorityFilter = snap.priorityFilter || 'all';
  if(typeof categoryFilter !== 'undefined') categoryFilter = snap.categoryFilter || 'all';
  if(typeof natureFilter !== 'undefined') natureFilter = snap.natureFilter || 'all';
  if(typeof recordTypeFilter !== 'undefined') recordTypeFilter = snap.recordTypeFilter || 'all';
  financialOnly = snap.financialOnly === true && recordTypeFilter === 'complaint';
  amountFrom = Number.isFinite(snap.amountFrom) ? snap.amountFrom : null;
  amountTo = Number.isFinite(snap.amountTo) ? snap.amountTo : null;
  amountOrder = ['asc','desc'].includes(snap.amountOrder) ? snap.amountOrder : '';
  if(typeof quickView !== 'undefined') quickView = snap.quickView==='mine'?'all':snap.quickView || 'all';
  if(typeof dateTypeFilter !== 'undefined') dateTypeFilter = snap.dateTypeFilter || 'created';
  if(typeof dateFrom !== 'undefined') dateFrom = snap.dateFrom || '';
  if(typeof dateTo !== 'undefined') dateTo = snap.dateTo || '';
  if(typeof registryPage !== 'undefined') registryPage = 1;
  if(typeof render === 'function') render();
}

function savedFiltersBarHtml(){
  const presets = loadSavedFilterPresets();
  const chips = presets.map((p, i) =>
    '<button type="button" class="filter-chip" data-action="apply-saved-filter" data-index="'+i+'" title="'+esc(p.name||'')+'">'+esc(p.name||('مرشح '+(i+1)))+'</button>'+
    '<button type="button" class="btn btn-sm btn-quiet" data-action="delete-saved-filter" data-index="'+i+'" aria-label="حذف المرشح" style="padding:2px 6px;min-width:auto">×</button>'
  ).join(' ');
  return '<div class="saved-filters-bar" >'+
    (chips?'<span class="small-copy" style="margin:0">مرشحات محفوظة:</span>':'')+
    chips+
    '<button type="button" class="btn btn-sm" data-action="save-current-filters">حفظ المرشحات الحالية</button>'+
    '</div>';
}

(function installSavedFilters(){
  document.addEventListener('click', function(e){
    const t = e.target && e.target.closest && e.target.closest('[data-action]');
    if(!t) return;
    const action = t.getAttribute('data-action');
    if(action === 'save-current-filters'){
      e.preventDefault();
      const name = window.prompt('اسم المرشح المحفوظ (مثال: شكاوى عاجلة):', '');
      if(!name || !String(name).trim()) return;
      const list = loadSavedFilterPresets();
      list.unshift({ name: String(name).trim().slice(0, 40), filters: currentRegistryFilterSnapshot(), at: new Date().toISOString() });
      if(!storeSavedFilterPresets(list)){toast('تعذر حفظ المرشحات على هذا الجهاز.','error');return;}
      if(typeof toast === 'function') toast('تم حفظ المرشح.');
      if(typeof render === 'function') render();
      return;
    }
    if(action === 'apply-saved-filter'){
      e.preventDefault();
      const i = Number(t.getAttribute('data-index'));
      const list = loadSavedFilterPresets();
      if(!list[i]) return;
      applyRegistryFilterSnapshot(list[i].filters);
      if(typeof toast === 'function') toast('طُبّق المرشح: ' + (list[i].name || ''));
      return;
    }
    if(action === 'delete-saved-filter'){
      e.preventDefault();
      const i = Number(t.getAttribute('data-index'));
      const list = loadSavedFilterPresets();
      if(!list[i]) return;
      list.splice(i, 1);
      if(!storeSavedFilterPresets(list)){toast('تعذر حفظ المرشحات على هذا الجهاز.','error');return;}
      if(typeof toast === 'function') toast('حُذف المرشح.');
      if(typeof render === 'function') render();
    }
  }, true);
})();
