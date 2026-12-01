'use strict';
const crypto = require('node:crypto');
const { createRolesService } = require('../roles/service');
const { storageFor } = require('../../lib/storage-codec');
const { diffComplaints: defaultDiff } = require('../../lib/complaint-state-diff');
const { DEFAULT_SETTINGS, DEFAULT_TEMPLATES } = require('../../lib/default-settings');
const { dayBoundary } = require('../../lib/work-time');
const { applyReplyTransition } = require('../../lib/reply-workflow');

const ALLOWED_TRANSITIONS = Object.freeze({
  draft: ['new', 'cancelled'],
  new: ['in_progress', 'cancelled', 'draft'],
  in_progress: ['closed', 'cancelled'],
  awaiting_reply: ['in_progress', 'closed', 'cancelled'],
  awaiting_approval: ['in_progress', 'closed', 'cancelled'],
  closed: [],
  cancelled: []
});
const STATUS_LABELS = Object.freeze({
  draft: 'مسودة', new: 'جديدة', in_progress: 'قيد المعالجة',
  awaiting_reply: 'بانتظار رد الجهة', awaiting_approval: 'بانتظار الاعتماد',
  closed: 'مغلقة', cancelled: 'ملغاة'
});
const REASON_REQUIRED = Object.freeze(new Set(['closed', 'cancelled']));
const EDITABLE_FIELDS = ['recordType','name','phone','province','entity','category','nature','priority','owner','summary','details','confidentiality','source','firstContactDate','amount'];

function emptyState() {
  return { complaints: [], notifications: [], templates: structuredClone(DEFAULT_TEMPLATES), settings: structuredClone(DEFAULT_SETTINGS) };
}

function createComplaintsService({ db, audit, logger, rolesService, singleOperator = false }) {
  const roles = rolesService || createRolesService({ db });
  const storage = storageFor(db);
  db.exec('CREATE TABLE IF NOT EXISTS complaint_counters(year INTEGER PRIMARY KEY, value INTEGER NOT NULL)');
  const actorFor = userId => db.prepare('SELECT id, username, role FROM users WHERE id=?').get(userId);
  /**
   * Raise every yearly counter to the archive maximum and never lower it.
   * The archive is scanned only here: at start-up (which also covers a restore followed by a
   * restart) and right after an import, never on the creation path (Issue #72).
   */
  function reconcileCounters() {
    const maximums = new Map();
    for (const row of db.prepare('SELECT id FROM complaints').iterate()) {
      const match = /^SY-(\d{4})-([0-9]{4,7})$/.exec(String(row && row.id || ''));
      if (!match) continue;
      const year = Number(match[1]), sequence = Number(match[2]);
      if (!Number.isSafeInteger(year) || !Number.isSafeInteger(sequence)) continue;
      maximums.set(year, Math.max(maximums.get(year) || 0, sequence));
    }
    const upsert = db.prepare(
      'INSERT INTO complaint_counters(year, value) VALUES(?, ?) ON CONFLICT(year) DO UPDATE SET value = MAX(value, excluded.value)'
    );
    db.transaction(() => { for (const [year, value] of maximums) upsert.run(year, value); })();
    return maximums;
  }
  reconcileCounters();
  function syncAudit() { if (!db.inTransaction && typeof audit?.syncHead === 'function') audit.syncHead(); }
  const statusUndos = new Map();
  const editUndos = new Map();

  // The decoded state is kept in memory and keyed by the stored row header (revision + updated_at),
  // so one action decodes it once instead of once per layer. Editing actions work on a private copy
  // (readStateForWrite) and every write drops the entry (persistState), so a shared snapshot is never
  // mutated or served after the stored bytes changed.
  let stateCache = null;

  function invalidateStateCache() { stateCache = null; }

  function readState() {
    const header = db.prepare('SELECT revision, updated_at FROM app_state WHERE id = 1').get();
    if (!header) { invalidateStateCache(); return { state: emptyState(), updatedAt: null, revision: 0 }; }
    const revision = Number(header.revision) || 0;
    const updatedAt = header.updated_at || null;
    if (stateCache && stateCache.revision === revision && stateCache.updatedAt === updatedAt) {
      return { state: stateCache.state, updatedAt, revision };
    }
    const row = db.prepare('SELECT state_json FROM app_state WHERE id = 1').get();
    if (!row) { invalidateStateCache(); return { state: emptyState(), updatedAt: null, revision: 0 }; }
    let state;
    try { state = storage.decodeJson(row.state_json, 'app-state'); }
    catch (error) { throw new Error('تعذر قراءة الحالة المحفوظة؛ أُوقف الحفظ لحماية البيانات.', { cause: error }); }
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new Error('الحالة المحفوظة تالفة.');
    if (!Array.isArray(state.complaints)) state.complaints = [];
    if (!Array.isArray(state.notifications)) state.notifications = [];
    if (!Array.isArray(state.templates)) state.templates = [];
    if (!state.settings || typeof state.settings !== 'object') state.settings = {};
    stateCache = { revision, updatedAt, state };
    return { state, updatedAt, revision };
  }

  /**
   * A mutating action swaps one record and appends to copied arrays, so it only needs its own
   * complaints array: the cached snapshot and every snapshot already handed to a readState caller
   * keep their records untouched, and an unchanged record keeps its identity.
   */
  function readStateForWrite() {
    const snapshot = readState();
    return { ...snapshot, state: { ...snapshot.state, complaints: (snapshot.state.complaints || []).slice() } };
  }

  /**
   * Always the stored bytes: a bulk save compares the caller's proposal against exactly what is
   * stored, even when the caller edited an object it received from the cache earlier.
   */
  function readStoredState() {
    invalidateStateCache();
    return readState();
  }

  function findIndex(state, complaintId) {
    let idx = (state.complaints || []).findIndex((c) => c && c.id === complaintId);
    if (idx >= 0) return idx;
    const row = db.prepare('SELECT payload_json FROM complaints WHERE id = ?').get(complaintId);
    if (row && row.payload_json) {
      try { state.complaints.push(storage.decodeJson(row.payload_json, 'complaint:' + complaintId)); return state.complaints.length - 1; }
      catch (_) { return -1; }
    }
    return -1;
  }

  function persistState(state, userId, now, nextRevision, auditEvents = [], {
    expectedCurrentRevision = null, createdComplaint = null, previousComplaints = null
  } = {}) {
    // Drop the cached snapshot before writing so a failed or conflicting write is never served from
    // memory afterwards, and the next read decodes the committed revision.
    invalidateStateCache();
    const stateJson = storage.encodeJson(state, 'app-state');
    const actorId = userId || (db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get() || {}).id || null;
    if (!actorId) throw new Error('لا يوجد مستخدم لتسجيل تحديث الحالة.');
    const revisionToWrite = Number(nextRevision);
    if (!Number.isSafeInteger(revisionToWrite) || revisionToWrite < 1) {
      throw new Error('رقم مراجعة الحالة غير صالح.');
    }
    let conflict = false;
    const tx = db.transaction(() => {
      // The caller passes the complaints it already decoded, so the previous snapshot is never
      // read and decrypted again inside the write (Issue #73).
      const previousById = new Map();
      for (const c of previousComplaints || []) if (c && typeof c.id === 'string') previousById.set(c.id, c);
      const existing = db.prepare('SELECT revision FROM app_state WHERE id = 1').get();
      if (existing) {
        if (expectedCurrentRevision !== null && expectedCurrentRevision !== undefined) {
          const cas = db.prepare(
            'UPDATE app_state SET state_json = ?, updated_by = ?, updated_at = ?, revision = ? WHERE id = 1 AND revision = ?'
          ).run(stateJson, actorId, now, revisionToWrite, Number(expectedCurrentRevision));
          if (cas.changes !== 1) {
            conflict = true;
            return;
          }
        } else {
          db.prepare(
            'UPDATE app_state SET state_json = ?, updated_by = ?, updated_at = ?, revision = ? WHERE id = 1'
          ).run(stateJson, actorId, now, revisionToWrite);
        }
      } else {
        if (expectedCurrentRevision !== null && expectedCurrentRevision !== undefined && Number(expectedCurrentRevision) !== 0) {
          conflict = true;
          return;
        }
        db.prepare(
          'INSERT INTO app_state(id, state_json, updated_by, updated_at, revision) VALUES (1, ?, ?, ?, ?)'
        ).run(stateJson, actorId, now, revisionToWrite);
      }
      if (conflict) return;
      const written = db.prepare('SELECT revision FROM app_state WHERE id = 1').get();
      if (!written || Number(written.revision) !== revisionToWrite) {
        throw new Error('فشل تثبيت رقم مراجعة الحالة.');
      }
      if (createdComplaint) {
        db.prepare('INSERT INTO complaints(id, payload_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(createdComplaint.id, storage.encodeJson(createdComplaint, 'complaint:' + createdComplaint.id), actorId, createdComplaint.created || now, now);
      }
      for (const c of createdComplaint ? [] : (state.complaints || [])) {
        if (!c || typeof c.id !== 'string') continue;
        const previous = previousById.get(c.id);
        // An unchanged record keeps its stored row (and its timestamp) instead of being re-encoded:
        // actions replace a record by a copy, so an identical reference is an identical record.
        if (previous === c) continue;
        if (previous && JSON.stringify(previous) === JSON.stringify(c)) continue;
        const payload = storage.encodeJson(c, 'complaint:' + c.id);
        const row = db.prepare('SELECT id FROM complaints WHERE id = ?').get(c.id);
        if (row) {
          db.prepare('UPDATE complaints SET payload_json = ?, updated_at = ? WHERE id = ?').run(payload, now, c.id);
        } else {
          db.prepare(
            'INSERT INTO complaints(id, payload_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
          ).run(c.id, payload, actorId, c.created || now, now);
        }
      }
      for (const event of auditEvents) {
        if (typeof audit === 'function') {
          audit(actorId, event.action, event.targetType || 'complaint', event.id ?? null, event.details || {});
        }
      }
    });
    tx();
    if (conflict) return { conflict: true };
    if (auditEvents.length) syncAudit();
    return { conflict: false, revision: revisionToWrite };
  }

  function saveState({ state, userId, expectedRevision, diffComplaints = defaultDiff, auditEvents = [] }) {
    const current = readStoredState();
    const currentRevision = Number(current.revision) || 0;
    if (expectedRevision === undefined || expectedRevision === null || Number.isNaN(Number(expectedRevision))) {
      return { conflict: true, currentRevision };
    }
    if (Number(expectedRevision) !== currentRevision) {
      return { conflict: true, currentRevision };
    }
    const prevById = new Map((current.state.complaints || []).map((c) => [c.id, c]));
    const ids = new Set();
    for (const complaint of state.complaints || []) {
      if (!complaint || typeof complaint.id !== 'string' || !complaint.id.trim() || complaint.id.length > 100 || ids.has(complaint.id)) {
        return { invalidTransition: true, error: 'معرّف الشكوى غير صالح أو مكرر.' };
      }
      ids.add(complaint.id);
    }
    if ([...prevById.keys()].some(id => !ids.has(id))) {
      return { invalidTransition: true, error: 'حذف الشكاوى غير مسموح عبر حفظ الحالة؛ استخدم إجراء الحذف المعتمد.' };
    }
    const actor = actorFor(userId);
    if (currentRevision > 0 && !roles.can(actor, 'settings.manage') && JSON.stringify(current.state.settings) !== JSON.stringify(state.settings)) {
      return { invalidTransition: true, error: 'إعدادات النظام لا يغيّرها إلا المدير.' };
    }
    for (const c of state.complaints || []) {
      const prev = prevById.get(c.id);
      if(singleOperator&&JSON.stringify(prev?.coAssistants||[])!==JSON.stringify(c.coAssistants||[]))return {invalidTransition:true,error:'المساعدون غير متاحين في هذا التطبيق.'};
      if (prev && prev.status !== c.status) {
        return { invalidTransition: true, error: 'تغيير الحالة غير مسموح عبر حفظ الحالة الكامل. استخدم مسار تغيير الحالة.' };
      }
      if (!prev && currentRevision > 0) {
        return { invalidTransition: true, error: 'إنشاء شكوى عبر حفظ الحالة غير مسموح؛ استخدم مسار تسجيل الشكاوى.' };
      }
      if (!prev) {
        if (c.reply) {
          const initial = applyReplyTransition({ singleOperator, previous: null, proposed: c.reply, actor,
            can: roles.can, now: new Date().toISOString() });
          if (!initial.ok) return { invalidTransition: true, error: initial.error };
          c.reply = initial.reply;
        }
        continue;
      }
      if (prev.created && c.created !== prev.created) {
        return { invalidTransition: true, error: 'لا يمكن تغيير تاريخ إنشاء الشكوى.' };
      }
      if ((prev.closedAt || null) !== (c.closedAt || null)) return { invalidTransition: true, error: 'تاريخ الإغلاق يُحدّث عبر مسار تغيير الحالة فقط.' };
      if (JSON.stringify(prev.statusHistory || []) !== JSON.stringify(c.statusHistory || [])) {
        return { invalidTransition: true, error: 'سجل الحالة يُحدَّث عبر مسار تغيير الحالة فقط.' };
      }
      // Assignment must use PATCH /complaints/:id (release-http forbids forged owner via state).
      if ((prev.owner || null) !== (c.owner || null)) {
        return { invalidTransition: true, error: 'تغيير المسؤول يتم عبر مسار الإسناد فقط.' };
      }
      if (prev.status === 'closed' || prev.status === 'cancelled' || prev.archivedAt) {
        if (JSON.stringify(prev) !== JSON.stringify(c)) {
          return { invalidTransition: true, error: 'لا يمكن تعديل شكوى مغلقة أو ملغاة عبر حفظ الحالة.' };
        }
      }
      const prevReply = prev.reply || null;
      const nextReply = c.reply || null;
      if (prevReply && !nextReply) return { invalidTransition: true, error: 'لا يمكن حذف الرد عبر حفظ الحالة.' };
      if (nextReply && JSON.stringify(prevReply) !== JSON.stringify(nextReply)) {
        const changed = applyReplyTransition({ singleOperator, previous: prevReply, proposed: nextReply, actor,
          can: roles.can, now: new Date().toISOString() });
        if (!changed.ok) return { invalidTransition: true, error: changed.error };
        c.reply = changed.reply;
      }
      const prevTl = Array.isArray(prev.timeline) ? prev.timeline : [];
      const nextTl = Array.isArray(c.timeline) ? c.timeline : [];
      if (nextTl.length > prevTl.length) {
        const actorName = actor?.username || '';
        for (let i = 0; i < nextTl.length - prevTl.length; i++) {
          const entry = nextTl[i];
          if (entry && entry.by && actorName && entry.by !== actorName && entry.by !== 'system' && entry.by !== 'النظام') {
            return { invalidTransition: true, error: 'لا يمكن إضافة أحداث باسم مستخدم آخر عبر حفظ الحالة.' };
          }
        }
      }
      if (JSON.stringify(prev.notes || []) !== JSON.stringify(c.notes || [])) {
        const prevNotes = Array.isArray(prev.notes) ? prev.notes : [];
        const nextNotes = Array.isArray(c.notes) ? c.notes : [];
        if (nextNotes.length < prevNotes.length) {
          return { invalidTransition: true, error: 'حذف الملاحظات غير مسموح عبر حفظ الحالة.' };
        }
        // The UI prepends new notes (c.notes.unshift), so stored notes are matched by content
        // and only the notes that are actually new must carry the acting account name.
        const persistedNotes = new Map();
        for (const note of prevNotes) {
          const key = JSON.stringify(note);
          persistedNotes.set(key, (persistedNotes.get(key) || 0) + 1);
        }
        const actorName = actor?.username || '';
        for (const note of nextNotes) {
          const key = JSON.stringify(note);
          const remaining = persistedNotes.get(key) || 0;
          if (remaining > 0) {
            persistedNotes.set(key, remaining - 1);
            continue;
          }
          if (note && note.by && actorName && note.by !== actorName) {
            return { invalidTransition: true, error: 'لا يمكن إضافة ملاحظة باسم مستخدم آخر.' };
          }
        }
      }
    }
    const now = new Date().toISOString();
    const nextRevision = currentRevision + 1;
    const complaintChanges = [];
    try {
      const diffs = diffComplaints(current.state.complaints || [], state.complaints || []);
      if (!Array.isArray(diffs)) throw new Error('Invalid complaint audit differences.');
      for (const d of diffs) complaintChanges.push({ action: d.action || 'complaint_updated', id: d.id, details: d.details || {} });
    } catch (error) { throw new Error('تعذر حساب سجل التغييرات؛ لم تُحفظ البيانات.', { cause: error }); }
    for (const c of state.complaints || []) {
      const prev = prevById.get(c.id);
      if (!prev) continue;
      if (JSON.stringify(prev.notes || []) !== JSON.stringify(c.notes || [])) {
        complaintChanges.push({ action: 'complaint_updated', id: c.id, details: { changes: { notes: { before: prev.notes || [], after: c.notes || [] } } } });
      }
    }
    if (JSON.stringify(current.state.settings || {}) !== JSON.stringify(state.settings || {})) {
      complaintChanges.push({ action: 'settings_updated', id: null, details: { before: current.state.settings || {}, after: state.settings || {} } });
    }
    const persisted = persistState(state, userId, now, nextRevision, [...complaintChanges, ...auditEvents], {
      expectedCurrentRevision: currentRevision, previousComplaints: current.state.complaints
    });
    if (persisted && persisted.conflict) {
      return { conflict: true, currentRevision: readState().revision };
    }
    // Seeding the first snapshot (revision 0) is the only save path that may introduce archive
    // identities outside creation/import, so align the counters once for it as well.
    if (currentRevision === 0 && (state.complaints || []).length) reconcileCounters();
    return { conflict: false, updatedAt: now, revision: nextRevision, complaintChanges };
  }

  function createComplaintCore({ body, userId, username, asDraft = false }) {
    const { state, revision } = readStateForWrite();
    const year = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Damascus', year: 'numeric' }).format(new Date()));
    // The yearly counter is the only source of the next serial inside the write transaction;
    // reconcileCounters() aligns it with the archive at start-up and after an import.
    const sequence = Number(db.prepare(
      'INSERT INTO complaint_counters(year, value) VALUES(?, 1) ON CONFLICT(year) DO UPDATE SET value = value + 1 RETURNING value'
    ).get(year).value);
    const id = 'SY-' + year + '-' + String(sequence).padStart(6, '0');
    const now = new Date().toISOString();
    const status = asDraft ? 'draft' : 'new';
    const complaint = {
      id, name: body.name || '', phone: body.phone || '', source: body.source || 'phone',
      province: body.province || 'غير محددة', entity: body.entity || '', category: body.category || 'غير مصنفة',
      nature: body.nature || '', priority: body.priority || 'normal', status,
      ...(singleOperator?{}:{owner:username||null}), summary: body.summary || '', details: body.details || '',
      firstContactDate: body.firstContactDate || null,
      ...(body.amount != null ? { amount: body.amount } : {}),
      ...(body.recordType ? { recordType: body.recordType } : {}),
      ...(body.relatedToCurrent ? { relatedToCurrent: body.relatedToCurrent } : {}),
      created: now, updated: now,
      due: new Date(Date.now() + (Number(state.settings.slaDays) || 7) * 86400000).toISOString(),
      notes: [], timeline: [{ event: asDraft ? 'حفظ مسودة' : ({ inquiry:'تسجيل الاستفسار', contact:'تسجيل التواصل' }[body.recordType] || 'تسجيل الشكوى'), by: username || 'system', at: now, detail: asDraft ? 'مسودة غير منشورة.' : 'تم الإنشاء عبر API.' }],
      referrals: [], reply: null, confidentiality: body.confidentiality || 'normal',
      attachments: [], ...(singleOperator?{}:{coAssistants:[]}), statusHistory: []
    };
    state.complaints = Array.isArray(state.complaints) ? state.complaints.slice() : [];
    state.complaints.push(complaint);
    const nextRevision = (Number(revision) || 0) + 1;
    const persisted = persistState(state, userId, now, nextRevision, [{ action: asDraft ? 'complaint_draft_saved' : 'complaint_created', id, details: { status, revision: nextRevision } }], { expectedCurrentRevision: revision, createdComplaint: complaint });
    if(persisted.conflict)throw new Error('تغيرت البيانات أثناء إنشاء السجل؛ لم يُحفظ السجل.');
    return { ok: true, complaint, revision: nextRevision };
  }

  function createComplaint(args) {
    const result = db.transaction(() => createComplaintCore(args))();
    syncAudit();
    return result;
  }

  function updateComplaint({ complaintId, body, userId, username }) {
    if(singleOperator&&['owner','coAssistants'].some(k=>Object.hasOwn(body||{},k)))return {ok:false,status:400,error:'الإسناد والمساعدون غير متاحين.'};
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const complaint = { ...state.complaints[idx] };
    if ((complaint.archivedAt || complaint.status === 'closed' || complaint.status === 'cancelled') && !(singleOperator && actorFor(userId)?.role === 'admin')) {
      return { ok: false, status: 409, error: 'لا يمكن تعديل شكوى مغلقة أو ملغاة.' };
    }
    const now = new Date().toISOString();
    const changes = {};
    for (const key of EDITABLE_FIELDS) {
      if (body && Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined) {
        const next = body[key];
        if (complaint[key] !== next) {
          if (key === 'owner' && !roles.can(actorFor(userId), 'complaints.assign')) {
            return { ok: false, status: 403, error: 'ليس لديك صلاحية الإسناد.' };
          }
          changes[key] = { before: complaint[key], after: next };
          complaint[key] = next;
        }
      }
    }
    if (!Object.keys(changes).length) return { ok: true, complaint, revision, unchanged: true };
    complaint.updated = now;
    complaint.timeline = Array.isArray(complaint.timeline) ? complaint.timeline.slice() : [];
    complaint.timeline.unshift({ event: 'تعديل البيانات', by: username || 'system', at: now, detail: Object.keys(changes).join(', ') });
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [{ action: 'complaint_updated', id: complaintId, details: { changes } }], { previousComplaints });
    for (const [key,value] of editUndos) if(value.expiresAt<Date.now())editUndos.delete(key);
    if(editUndos.size>=100)editUndos.delete(editUndos.keys().next().value);
    const undoToken=crypto.randomBytes(32).toString('hex'),undoExpiresAt=Date.now()+60000;
    editUndos.set(undoToken,{complaintId,userId,changes,revision:nextRevision,expiresAt:undoExpiresAt});
    return { ok: true, complaint, revision: nextRevision, undoToken, undoExpiresAt };
  }

  function undoEdit({complaintId,token,userId,username}) {
    const record=editUndos.get(token);
    if(!record||record.complaintId!==complaintId)return {ok:false,status:409,error:'رمز التراجع غير صالح.'};
    if(record.userId!==userId)return {ok:false,status:403,error:'غير مصرح بالتراجع.'};
    if(record.changes.owner&&!roles.can(actorFor(userId),'complaints.assign'))return {ok:false,status:403,error:'ليس لديك صلاحية الإسناد.'};
    const {state,revision}=readStateForWrite(),idx=findIndex(state,complaintId);
    if(Date.now()>record.expiresAt||revision!==record.revision||idx<0){editUndos.delete(token);return {ok:false,status:409,error:'انتهت مهلة التراجع أو وُجد تعديل أحدث.'};}
    const complaint={...state.complaints[idx]};
    if((complaint.archivedAt||['closed','cancelled'].includes(complaint.status)) && !(singleOperator && actorFor(userId)?.role==='admin'))return {ok:false,status:409,error:'لا يمكن التراجع بعد إغلاق السجل.'};
    const previousComplaints=state.complaints.slice();
    const changes={};
    for(const [key,value] of Object.entries(record.changes)){
      changes[key]={before:complaint[key],after:value.before};
      if(value.before===undefined)delete complaint[key];else complaint[key]=value.before;
    }
    const now=new Date().toISOString();complaint.updated=now;
    complaint.timeline=Array.isArray(complaint.timeline)?complaint.timeline.slice():[];
    complaint.timeline.unshift({event:'تراجع عن تعديل البيانات',by:username||'system',at:now,detail:Object.keys(changes).join(', ')});
    state.complaints[idx]=complaint;
    persistState(state,userId,now,revision+1,[{action:'complaint_edit_undone',id:complaintId,details:{changes}}],{previousComplaints});
    editUndos.delete(token);return {ok:true,complaint,revision:revision+1};
  }

  function changeStatus({ complaintId, toStatus, reason, userId, username, closureException, approvalId, completeProcessing = false }) {
    if (!complaintId || typeof complaintId !== 'string') return { ok: false, status: 400, error: 'معرّف الشكوى غير صالح.' };
    if (['awaiting_reply', 'awaiting_approval'].includes(toStatus) || !Object.prototype.hasOwnProperty.call(ALLOWED_TRANSITIONS, toStatus)) return { ok: false, status: 400, error: 'حالة غير معروفة.' };
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const complaint = { ...state.complaints[idx] };
    const fromStatus = complaint.status || 'new';
    const previousClosedAt = complaint.closedAt || complaint.closed || (complaint.statusHistory || []).filter(h => h.to === 'closed').at(-1)?.at || null;
    if (complaint.archivedAt) return { ok: false, status: 409, error: 'السجل مؤرشف.' };
    if (fromStatus === toStatus) return { ok: true, unchanged: true, complaint, revision };
    const allowed = ALLOWED_TRANSITIONS[fromStatus] || [];
    const directCompletion = completeProcessing === true && fromStatus === 'new' && toStatus === 'closed';
    if (!allowed.includes(toStatus) && !directCompletion && !(toStatus === 'in_progress' && ['closed','cancelled'].includes(fromStatus))) {
      return { ok: false, status: 409, error: `لا يمكن الانتقال من «${STATUS_LABELS[fromStatus] || fromStatus}» إلى «${STATUS_LABELS[toStatus] || toStatus}».` };
    }
    if (toStatus === 'in_progress' && ['closed','cancelled'].includes(fromStatus)) {
      const actor = actorFor(userId);
      if (!roles.can(actor, 'complaints.reopen') && actor?.role !== 'admin') {
        return { ok: false, status: 403, error: 'إعادة الفتح تتطلب صلاحية خاصة.' };
      }
      if (!reason || !String(reason).trim()) {
        return { ok: false, status: 400, error: 'سبب إعادة الفتح مطلوب.' };
      }
    }
    if (toStatus === 'closed' && !singleOperator) {
      const openRefs = (complaint.referrals || []).filter((r) => r && !r.response);
      if (openRefs.length) return { ok: false, status: 409, error: 'لا يمكن الإغلاق قبل استلام ردود الإحالات.' };
    }
    if (toStatus === 'cancelled') {
      const hasOfficial = (complaint.referrals || []).some((r) => r && r.entity);
      if (hasOfficial && !approvalId && !singleOperator) {
        return { ok: false, status: 409, approvalRequired: true, error: 'الإلغاء بعد إحالة رسمية يتطلب موافقة ثانية.' };
      }
    }
    if (REASON_REQUIRED.has(toStatus) && (!reason || !String(reason).trim())) {
      return { ok: false, status: 400, error: 'سبب الانتقال مطلوب للإغلاق أو الإلغاء.' };
    }
    const now = new Date().toISOString();
    complaint.status = toStatus;
    if (toStatus === 'closed') complaint.closedAt = now;
    else if (fromStatus === 'closed') { delete complaint.closedAt; delete complaint.closed; }
    complaint.updated = now;
    complaint.statusHistory = Array.isArray(complaint.statusHistory) ? complaint.statusHistory.slice() : [];
    complaint.statusHistory.push({ from: fromStatus, to: toStatus, at: now, by: username || null, reason: reason || null });
    complaint.timeline = Array.isArray(complaint.timeline) ? complaint.timeline.slice() : [];
    complaint.timeline.unshift({ event: 'تغيير الحالة', by: username || 'system', at: now, detail: `من ${STATUS_LABELS[fromStatus] || fromStatus} إلى ${STATUS_LABELS[toStatus] || toStatus}${reason ? ' — ' + reason : ''}` });
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [{ action: 'complaint_status_changed', id: complaintId, details: { from: fromStatus, to: toStatus, reason: reason || null } }], { previousComplaints });
    const undoToken = crypto.randomUUID();
    const undoExpiresAt = Date.now() + 60000;
    statusUndos.set(undoToken, {
      complaintId,
      from: fromStatus,
      to: toStatus,
      previousClosedAt: fromStatus === 'closed' ? previousClosedAt : null,
      userId,
      revision: nextRevision,
      expiresAt: undoExpiresAt
    });
    return { ok: true, complaint, revision: nextRevision, unchanged: false, undoToken, undoExpiresAt };
  }

  function undoStatus({ complaintId, token, userId, username }) {
    if (!token || !statusUndos.has(token)) {
      return { ok: false, status: 409, error: 'رمز التراجع غير صالح.' };
    }
    const record = statusUndos.get(token);
    if (record.userId !== userId) {
      return { ok: false, status: 403, error: 'غير مصرح بالتراجع.' };
    }
    if (record.complaintId && complaintId && record.complaintId !== complaintId) {
      return { ok: false, status: 409, error: 'رمز التراجع لا يطابق الشكوى.' };
    }
    if (Date.now() > record.expiresAt) {
      statusUndos.delete(token);
      return { ok: false, status: 409, error: 'انتهت صلاحية التراجع.' };
    }
    const { state, revision } = readStateForWrite();
    if (Number(revision) !== Number(record.revision)) {
      statusUndos.delete(token);
      return { ok: false, status: 409, error: 'تغيرت مراجعة الحالة.' };
    }
    const idx = findIndex(state, record.complaintId || complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const complaint = { ...state.complaints[idx] };
    if (complaint.status !== record.to) {
      statusUndos.delete(token);
      return { ok: false, status: 409, error: 'الحالة تغيّرت.' };
    }
    const now = new Date().toISOString();
    complaint.status = record.from;
    if (record.from === 'closed') complaint.closedAt = record.previousClosedAt || now;
    else if (record.to === 'closed') { delete complaint.closedAt; delete complaint.closed; }
    complaint.updated = now;
    complaint.statusHistory = Array.isArray(complaint.statusHistory) ? complaint.statusHistory.slice() : [];
    complaint.statusHistory.push({
      from: record.to,
      to: record.from,
      at: now,
      by: username || null,
      reason: 'تراجع فوري'
    });
    complaint.timeline = Array.isArray(complaint.timeline) ? complaint.timeline.slice() : [];
    complaint.timeline.unshift({
      event: 'تراجع عن تغيير الحالة',
      at: now,
      by: username || 'system',
      detail: (STATUS_LABELS[record.to] || record.to) + ' ← ' + (STATUS_LABELS[record.from] || record.from)
    });
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    statusUndos.delete(token);
    persistState(state, userId, now, nextRevision, [{
      action: 'complaint_status_undone',
      id: record.complaintId || complaintId,
      details: { from: record.to, to: record.from }
    }], { previousComplaints });
    return { ok: true, complaint, revision: nextRevision };
  }

  function deleteComplaint({ complaintId, userId, reason } = {}) {
    if (!singleOperator || actorFor(userId)?.role !== 'admin') return { ok: false, status: 409, error: 'الحذف يتطلب موافقة.' };
    const normalized = typeof reason === 'string' ? reason.trim() : '';
    if (normalized.length < 3 || normalized.length > 500) return { ok: false, status: 409, error: 'أدخل سبب الحذف (3 إلى 500 حرف). لن تُحذف الأدلة من الأرشيف.' };
    const result = archiveComplaint({ complaintId, userId, reason: normalized });
    return result.ok ? { ...result, deletedId: complaintId } : result;
  }
  function archiveComplaint({ complaintId, userId, reason, approvalId } = {}) {
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const complaint = { ...state.complaints[idx] };
    if (complaint.archivedAt) return { ok: true, unchanged: true, complaint, revision };
    const now = new Date().toISOString();
    complaint.archivedAt = now;
    complaint.archiveReason = reason || null;
    complaint.updated = now;
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [{ action: 'complaint_archived', id: complaintId, details: { reason: reason || null } }], { previousComplaints });
    return { ok: true, complaint, revision: nextRevision };
  }
  function addReferral({ complaintId, entity, due, note, userId, username } = {}) {
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const prev = state.complaints[idx];
    if (['closed', 'cancelled'].includes(prev.status) || prev.archivedAt) return { ok: false, status: 409, error: 'لا يمكن إحالة شكوى مغلقة.' };
    const fromStatus = prev.status || 'new';
    const now = new Date().toISOString();
    const referral = {
      entity: entity || '',
      due: due || null,
      note: note || '',
      at: now,
      by: username || null,
      response: null
    };
    const complaint = { ...prev };
    complaint.referrals = Array.isArray(prev.referrals) ? prev.referrals.slice() : [];
    complaint.referrals.push(referral);
    complaint.status = 'awaiting_reply';
    complaint.updated = now;
    complaint.statusHistory = Array.isArray(prev.statusHistory) ? prev.statusHistory.slice() : [];
    complaint.statusHistory.push({
      from: fromStatus,
      to: 'awaiting_reply',
      at: now,
      by: username || null,
      reason: note || null
    });
    complaint.timeline = Array.isArray(prev.timeline) ? prev.timeline.slice() : [];
    complaint.timeline.unshift({
      event: 'إحالة',
      by: username || 'system',
      at: now,
      detail: entity || ''
    });
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [
      { action: 'complaint_referred', id: complaintId, details: { entity, due: due || null } },
      { action: 'complaint_status_changed', id: complaintId, details: { from: fromStatus, to: 'awaiting_reply' } }
    ], { previousComplaints });
    return { ok: true, complaint, revision: nextRevision };
  }
  function recordReferralResponse({ complaintId, index, response, userId, username } = {}) {
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const complaint = { ...state.complaints[idx] };
    const referrals = Array.isArray(complaint.referrals) ? complaint.referrals.slice() : [];
    if (index < 0 || index >= referrals.length) return { ok: false, status: 400, error: 'إحالة غير موجودة.' };
    const now = new Date().toISOString();
    referrals[index] = { ...referrals[index], response: response || '', respondedAt: now, respondedBy: username || null };
    complaint.referrals = referrals;
    complaint.updated = now;
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [{ action: 'referral_response', id: complaintId, details: { index } }], { previousComplaints });
    return { ok: true, complaint, revision: nextRevision };
  }
  function linkDuplicate({ complaintId, targetId, originalId, userId, username } = {}) {
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    targetId = targetId || originalId;
    const targetIdx = findIndex(state, targetId);
    if (idx < 0 || targetIdx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    if (complaintId === targetId) return { ok: false, status: 400, error: 'لا يمكن ربط الشكوى بنفسها.' };
    const target = state.complaints[targetIdx];
    if (target.duplicateOf === complaintId) return { ok: false, status: 400, error: 'ربط دائري غير مسموح.' };
    const complaint = { ...state.complaints[idx] };
    const now = new Date().toISOString();
    complaint.duplicateOf = targetId;
    complaint.updated = now;
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [{ action: 'complaint_linked_duplicate', id: complaintId, details: { targetId } }], { previousComplaints });
    return { ok: true, complaint, revision: nextRevision };
  }
  function actOnReply({ complaintId, action, userId, username, text } = {}) {
    const { state, revision } = readStateForWrite();
    const idx = findIndex(state, complaintId);
    if (idx < 0) return { ok: false, status: 404, error: 'الشكوى غير موجودة.' };
    const complaint = { ...state.complaints[idx] };
    if (complaint.archivedAt || ['closed', 'cancelled'].includes(complaint.status)) return { ok: false, status: 409, error: 'الشكوى مغلقة أو مؤرشفة.' };
    const statuses = { draft: 'draft', review: 'review', approve: 'approved', sent: 'sent' };
    if (!Object.hasOwn(statuses, action)) return { ok: false, status: 400, error: 'إجراء رد غير معروف.' };
    const now = new Date().toISOString();
    const proposed = { ...(complaint.reply || {}), status: statuses[action],
      text: action === 'draft' && text !== undefined ? text : complaint.reply?.text || '' };
    const changed = applyReplyTransition({ singleOperator, previous: complaint.reply || null, proposed,
      actor: actorFor(userId), can: roles.can, now, action });
    if (!changed.ok) return changed;
    const reply = changed.reply;
    complaint.reply = reply;
    complaint.updated = now;
    const previousComplaints = state.complaints.slice();
    state.complaints[idx] = complaint;
    const nextRevision = (Number(revision) || 0) + 1;
    persistState(state, userId, now, nextRevision, [{ action: 'reply_' + action, id: complaintId, details: { status: reply.status } }], { previousComplaints });
    return { ok: true, complaint, revision: nextRevision };
  }
  function runReminders(asOf = new Date()) {
    // Read-only while nothing is due, so an idle cycle never decrypts the archive again (Issue #73).
    const { state, revision } = readState();
    const now = asOf instanceof Date ? asOf : new Date(asOf);
    const configuredHours = Number(state.settings?.completionReminderHours);
    const reminderHours = Number.isInteger(configuredHours) && configuredHours >= 1 && configuredHours <= 720 ? configuredHours : 24;
    let sent = 0;
    const events = [];
    const nextComplaints = (state.complaints || []).map((c) => {
      if (!c || c.archivedAt || ['closed', 'cancelled'].includes(c.status)) return c;
      if (c.completionReminderStopped) return c;
      const incomplete = !String(c.id||'').trim() || !String(c.summary||'').trim() || String(c.summary).trim()==='مسودة بانتظار الاستكمال';
      if (!incomplete) return c;
      const created = Date.parse(c.created);
      if (!Number.isFinite(created)) return c;
      const hours = (now.getTime() - created) / 3600000;
      if (hours < reminderHours) return c;
      const last = c.lastCompletionReminderAt ? Date.parse(c.lastCompletionReminderAt) : 0;
      if (last && (now.getTime() - last) < reminderHours * 3600000) return c;
      sent += 1;
      events.push({ action: 'completion_reminded', id: c.id, details: {} });
      return { ...c, lastCompletionReminderAt: now.toISOString() };
    });
    if (!sent) return 0;
    const previousComplaints = state.complaints;
    const nextRevision = (Number(revision) || 0) + 1;
    const systemUser = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get();
    const safeSystemId = systemUser ? systemUser.id : null;
    persistState({ ...state, complaints: nextComplaints }, safeSystemId, now.toISOString(), nextRevision, events, { previousComplaints });
    return sent;
  }

  return {
    readState, saveState, reconcileCounters, createComplaint, updateComplaint, deleteComplaint, archiveComplaint,
    changeStatus, undoStatus, undoEdit, addReferral, recordReferralResponse, linkDuplicate, actOnReply, runReminders,
    ALLOWED_TRANSITIONS, REASON_REQUIRED, STATUS_LABELS
  };
}

module.exports = { createComplaintsService, ALLOWED_TRANSITIONS, REASON_REQUIRED };
