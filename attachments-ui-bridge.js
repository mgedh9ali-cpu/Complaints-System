/**
 * Compact attachments UI for intake + detail (no oversized native file controls).
 */
(() => {
  'use strict';
  if (typeof MutationObserver !== 'function' || !document.body) return;
  const $ = (s, r = document) => r.querySelector(s);

  function notify(msg, kind) {
    if (typeof toast === 'function') toast(msg, kind);
    else if (window.__complaintsNotify) window.__complaintsNotify(msg, kind);
    else console.log(msg);
  }

  const audioUrls = new Map();
  const transcriptionJobs = new Map();
  const summaryJobs = new Map();
  const supportedAttachments = /\.(pdf|jpe?g|png|webp|gif|docx?|xlsx?|txt|csv|opus|ogg)$/i;

  function isAttachableFile(file) {
    return file.size > 0 && file.size <= 5 * 1024 * 1024 && supportedAttachments.test(file.name);
  }

  function mergeIntakeFiles(existing, added) {
    const files = new Map(existing.map(file => [file.name + ':' + file.size + ':' + file.lastModified, file]));
    for (const file of added) files.set(file.name + ':' + file.size + ':' + file.lastModified, file);
    return Array.from(files.values());
  }

  function showAudioPlayer(button, bytes) {
    if (!button.isConnected) return;
    const player = document.createElement('audio');
    player.controls = true;
    player.setAttribute('aria-label', button.textContent);
    const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/ogg' }));
    audioUrls.set(player, url);
    player.src = url;
    button.replaceWith(player);
    player.addEventListener('error', () => notify('تعذّر تشغيل هذا التسجيل.', 'error'), { once: true });
    player.play().catch(() => {});
  }

  const observer = new MutationObserver(() => {
    for (const [audio, url] of audioUrls) {
      if (audio.isConnected) continue;
      audio.pause();
      URL.revokeObjectURL(url);
      audioUrls.delete(audio);
    }
    for (const jobs of [transcriptionJobs, summaryJobs]) {
      for (const [button, controller] of jobs) if (!button.isConnected) controller.abort();
    }
    injectIntoNewForm();
    injectIntoDetail();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  function injectIntoNewForm() {
    const form = $('#newComplaintForm');
    if (!form || form.dataset.attachInjected) return;
    const mount = form.querySelector('#intakeAttachmentsMount');
    if (!mount) return;
    form.dataset.attachInjected = '1';

    const wrap = document.createElement('div');
    wrap.className = 'form-field full attach-field';
    wrap.innerHTML = `
      <label for="cAttachments">مرفقات (اختياري)</label>
      <div class="attach-dropzone" id="cAttachZone">
        <input type="file" id="cAttachments" class="attach-input-hidden" multiple
          accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.doc,.docx,.xls,.xlsx,.txt,.csv,.opus,.ogg">
        <button type="button" class="btn btn-sm" id="cAttachPick">اختيار ملفات</button>
        <span class="attach-hint">PDF · صور · Word · Excel · نص · صوت واتساب — حتى 5 ملفات × 5MB</span>
      </div>
      <div id="cAttachPreview" class="attach-preview" hidden></div>
    `;
    mount.appendChild(wrap);
    mountWhatsAppImport(form);

    const input = $('#cAttachments');
    $('#cAttachPick')?.addEventListener('click', () => input?.click());
    const selectedFiles = () => typeof intakeWizard === 'object' ? intakeWizard.files || [] : [];
    function showSelected(files) {
      const box = $('#cAttachPreview');
      if (!box) return;
      box.hidden = !files.length;
      box.innerHTML = files.map((f,index) => `<span class="attach-chip">${escapeHtml(f.name)} <small>(${Math.round(f.size / 1024)} ك.ب)</small><button type="button" class="btn btn-sm" data-remove-intake-file="${index}" aria-label="إزالة ${escapeHtml(f.name)}">إزالة</button></span>`).join('');
    }
    $('#cAttachPreview')?.addEventListener('click', event => {
      const button=event.target.closest('[data-remove-intake-file]');
      if(!button||typeof intakeWizard!=='object')return;
      const index=Number(button.dataset.removeIntakeFile);
      if(!Number.isInteger(index)||index<0||index>=intakeWizard.files.length)return;
      intakeWizard.files=intakeWizard.files.filter((_,i)=>i!==index);
      if(input)input.value='';
      showSelected(intakeWizard.files);
    });
    showSelected(selectedFiles());
    input?.addEventListener('change', () => {
      const files = mergeIntakeFiles(selectedFiles(), Array.from(input.files || []));
      input.value = '';
      if (files.length > 5) {
        notify('يسمح السجل بخمسة مرفقات. أزل مرفقًا قبل إضافة المزيد.', 'error');
        return;
      }
      if (typeof intakeWizard === 'object') intakeWizard.files = files;
      showSelected(files);
    });
  }

  function mountWhatsAppImport(form) {
    if (typeof parseWhatsAppExport !== 'function' || typeof summarizeWhatsAppExport !== 'function') return;
    const panel = document.createElement('details');
    panel.className = 'intake-additional intake-whatsapp';
    panel.innerHTML = '<summary>وارد واتساب</summary>' +
      '<details class="intake-paste"><summary>لصق رسالة من واتساب</summary>' +
      '<label class="form-field">نص الرسالة <textarea class="textarea-field" rows="4" maxlength="10000" data-chat-paste placeholder="ألصق رسالة المواطن كما وصلت"></textarea></label>' +
      '<button type="button" class="btn btn-sm" data-read-paste>جهّز البيانات الأولية</button></details>' +
      '<label class="form-field">استيراد تسجيلات فقط <input type="file" multiple accept=".opus,.ogg,audio/ogg" data-voice-only></label>' +
      '<div class="form-grid">' +
      '<p class="form-field full small-copy">صدّر المحادثة من واتساب أعمال مع الوسائط. فك ضغط التصدير إن لزم، ثم اختر ملف النص وملفات الوسائط التي تريد مراجعتها.</p>' +
      '<label class="form-field">ملف المحادثة <input type="file" accept=".txt,text/plain" data-chat></label>' +
      '<label class="form-field">ترتيب التاريخ <select class="select-field" data-order><option value="dmy">يوم / شهر / سنة</option><option value="mdy">شهر / يوم / سنة</option></select></label>' +
      '<div class="form-field full"><button type="button" class="btn btn-sm" data-read-chat>قراءة المحادثة</button></div>' +
      '<p class="form-field full small-copy" role="status" data-chat-status></p></div>' +
      '<div data-chat-review hidden>' +
      '<label class="form-field">مرسل الشكوى أو الاستفسار <select class="select-field" data-sender></select></label>' +
      '<label class="form-field">وسائط التصدير <input type="file" multiple data-media></label>' +
      '<label><input type="checkbox" data-archive> إرفاق النص الأصلي بالسجل</label>' +
      '<div data-media-chosen></div><div data-transcripts></div>' +
      '<p class="small-copy" data-transcription-mode></p>' +
      '<p class="small-copy" data-voice-counts role="status"></p>' +
      '<section class="intake-analysis" data-analysis hidden><p data-analysis-label role="status"></p><progress data-analysis-progress aria-label="تقدم معالجة المحادثة"></progress><p data-analysis-elapsed class="small-copy"></p></section>' +
      '<button type="button" class="btn btn-sm" data-bulk-transcribe hidden>تفريغ التسجيلات المتاحة</button>' +
      '<button type="button" class="btn btn-primary btn-sm" data-smart-summary hidden>تلخيص بالنموذج المحلي</button>' +
      '<button type="button" class="btn btn-sm" data-preview-chat>معاينة مقتطفات المحادثة</button>' +
      '<p class="small-copy" data-summary-mode></p>' +
      '<details class="intake-analysis" data-retry-panel hidden><summary>إعادة المحاولة</summary>' +
      '<label class="form-field">ملاحظة للمراجعة (اختياري) <input class="field" maxlength="400" data-retry-note placeholder="مثال: راجع رقم المعاملة وآخر رد"></label>' +
      '<button type="button" class="btn btn-sm" data-retry-review>إعادة التفريغ الناقص وتدقيق الملخص</button></details>' +
      '<div data-summary-review hidden><label class="form-field">عنوان السجل <input class="field" maxlength="180" data-summary-title></label>' +
      '<div class="form-grid"><label class="form-field">الاسم المقترح <input class="field" maxlength="120" data-review-name></label>' +
      '<label class="form-field">هاتف التواصل <input class="field" dir="ltr" inputmode="tel" maxlength="40" data-review-phone></label>' +
      '<label class="form-field">رقم المعاملة أو الطلب <input class="field" maxlength="40" data-review-reference></label></div>' +
      '<section class="whatsapp-sources" data-field-sources hidden><h3>مصادر البيانات</h3><div data-source-buttons></div>'+
      '<div class="whatsapp-source-preview" data-source-preview hidden tabindex="-1"><p data-source-meta></p><p data-source-text></p><div data-source-audio></div></div></section>' +
      '<section data-important hidden><h3>أهم النقاط</h3><ul></ul></section>' +
      '<label class="form-field">ملخص المحادثة <textarea class="textarea-field" rows="5" maxlength="10000" data-summary></textarea></label>' +
      '<p class="small-copy" data-summary-meta></p><details data-summary-evidence hidden><summary>الرسائل التي استند إليها الملخص</summary><ol></ol></details>' +
      '<label class="form-field" hidden data-transcript-archive-label><span><input type="checkbox" data-transcript-archive> إرفاق النص الكامل للتفريغ</span></label>' +
      '<button type="button" class="btn btn-primary btn-sm" data-apply-chat>نقل المعلومات إلى النموذج</button></div></div>';
    form.prepend(panel);
    const find = selector => $(selector, panel);
    const chatInput = find('[data-chat]');
    const voiceOnly = find('[data-voice-only]');
    const pasteInput = find('[data-chat-paste]');
    const mediaInput = find('[data-media]');
    const status = find('[data-chat-status]');
    const review = find('[data-chat-review]');
    const summaryReview = find('[data-summary-review]');
    const sender = find('[data-sender]');
    const transcripts = find('[data-transcripts]');
    const mediaChosen = find('[data-media-chosen]');
    const mode = find('[data-transcription-mode]');
    let parsed;
    let selectedMedia = [];
    let proposal;
    let canTranscribe = false;
    let canSummarize = false;
    let automaticTimer;
    let bulkRunning = false;
    const voices = new Map();
    const bulk = find('[data-bulk-transcribe]');
    const smart = find('[data-smart-summary]');
    const retry = find('[data-retry-review]');
    let progressClock;
    function progress(label, done, total) {
      const container = find('[data-analysis]');
      const bar = find('[data-analysis-progress]');
      container.hidden = false;
      find('[data-analysis-label]').textContent = label;
      if (total) { bar.max = total; bar.value = done; }
      else bar.removeAttribute('value');
      clearInterval(progressClock);
      const elapsed = find('[data-analysis-elapsed]');
      elapsed.textContent = '';
      if (!total) {
        const start = Date.now();
        progressClock = setInterval(() => {
          if (!panel.isConnected) return clearInterval(progressClock);
          elapsed.textContent = 'الوقت المنقضي ' + Math.floor((Date.now()-start)/1000) + ' ثانية';
        }, 1000);
      }
    }
    function finishProgress(label) {
      clearInterval(progressClock);
      if (label) progress(label,1,1);
      else find('[data-analysis]').hidden = true;
    }


    const summaryReady = requestApi('/api/whatsapp/summary').then(response => {
      canSummarize = response.configured;
      smart.hidden = !canSummarize;
      find('[data-summary-mode]').textContent = response.configured ?
        'التلخيص بالنموذج المحلي يكتب المشكلة والطلب وآخر متابعة. راجعه مع الرسائل الأصلية.' :
        'لتفعيل كتابة ملخص بالعربية، راجع إعداد Ollama في دليل المستودع.';
    }).catch(() => {
      find('[data-summary-mode]').textContent = 'يمكنك معاينة المقتطفات ومراجعتها.';
    });

    const transcriptionReady = requestApi('/api/whatsapp/transcription').then(response => {
      canTranscribe = response.available;
      mode.textContent = canTranscribe ? 'راجع نص التفريغ الآلي قبل اعتماده.' :
        'التفريغ اليدوي متاح. لتفعيل التفريغ الآلي المحلي راجع إعداد Whisper في دليل المستودع.';
      refreshTranscriptionButtons();
    }).catch(() => {
      mode.textContent = 'يمكن كتابة التفريغ يدويًا أثناء الاستماع.';
    });

    const toolsReady = Promise.all([summaryReady, transcriptionReady]);

    function invalidateSummary() {
      summaryJobs.get(smart)?.abort();
      proposal = null;
      summaryReview.hidden = true;
    }
    function refreshTranscriptionButtons() {
      for (const button of transcripts.querySelectorAll('[data-transcribe]')) button.hidden = !canTranscribe;
      bulk.hidden = !canTranscribe;
      updateVoiceCounts();
    }

    function updateVoiceCounts() {
      let matched = 0;
      let transcribed = 0;
      let ready = 0;
      for (const { file, input, hint, button } of voices.values()) {
        if (file) matched++;
        if (input.value.trim()) {
          transcribed++;
          hint.textContent = 'يوجد تفريغ نصي يمكن إدراجه في الملخص. راجع النص قبل الحفظ.';
        } else if (file) {
          ready++;
          hint.textContent = 'الملف متاح للاستماع والإرفاق. أضف تفريغًا لكي يدخل مضمونه في الملخص.';
        } else {
          hint.textContent = 'الملف غير متاح هنا. اختر التسجيل المطابق أو اكتب تفريغه يدويًا.';
        }
        if (button) button.disabled = bulkRunning || input.readOnly;
      }
      bulk.disabled = bulkRunning || !ready || [...voices.values()].some(voice => voice.input.readOnly);
      const counts = find('[data-voice-counts]');
      counts.textContent = voices.size ?
        'التسجيلات ' + voices.size + ' · ملفات مطابقة ' + matched + ' · لديها تفريغ ' + transcribed +
        ' · دون ملف مطابق ' + (voices.size - matched) : 'لا توجد إشارات لتسجيلات صوتية في النص المستورد.';
    }
    function clearPreview() {
      clearTimeout(automaticTimer);
      parsed = null;
      finishProgress();
      find('[data-retry-panel]').hidden = true;
      find('[data-retry-note]').value = '';
      invalidateSummary();
      review.hidden = true;
      status.textContent = '';
      sender.replaceChildren();
      transcripts.replaceChildren();
      voices.clear();
      mediaChosen.replaceChildren();
      mediaInput.value = '';
      selectedMedia = [];
      find('[data-archive]').checked = false;
    }
    function showAudioChoices() {
      // Preserve typed transcripts while replacing selected media.
      const previous = new Map(Array.from(transcripts.querySelectorAll('textarea'), field =>
        [field.dataset.messageId, field.value]));
      transcripts.replaceChildren();
      voices.clear();
      mediaChosen.replaceChildren();
      const files = selectedMedia;
      const attachmentNameKey = name => name.normalize('NFC').toLowerCase();
      const audioFilesByName = new Map();
      for (const [index, file] of files.entries()) {
        const row = document.createElement('label');
        row.className = 'form-field';
        const include = document.createElement('input');
        include.type = 'checkbox';
        include.dataset.mediaIndex = index;
        include.disabled = !isAttachableFile(file);
        include.checked = !include.disabled;
        row.append(include, file.name + (include.disabled ? ' — غير مدعوم أو يتجاوز 5 ميغابايت' : ''));
        mediaChosen.append(row);
        if (!include.disabled && /\.(opus|ogg)$/i.test(file.name)) {
          const key = attachmentNameKey(file.name);
          audioFilesByName.set(key, audioFilesByName.has(key) ? null : file);
        }
      }

      for (const message of parsed.messages.filter(message => message.audio)) {
        const row = document.createElement('div');
        row.className = 'form-field';
        const label = document.createElement('label');
        label.textContent = message.sender + ' · ' + (message.attachmentName || 'تسجيل غير مضمّن') + ' — تفريغ اختياري';
        const input = document.createElement('textarea');
        input.className = 'textarea-field';
        input.dataset.messageId = message.id;
        input.maxLength = 10000;
        input.rows = 2;
        input.value = previous.get(String(message.id)) || '';
        label.append(input);
        row.append(label);
        const file = message.attachmentName && audioFilesByName.get(attachmentNameKey(message.attachmentName));
        const hint = document.createElement('small');
        const voice = { file, input, hint };
        voices.set(message.id, voice);
        row.append(hint);
        if (file) {
          const play = document.createElement('button');
          play.type = 'button';
          play.className = 'btn btn-sm';
          play.textContent = 'تشغيل التسجيل';
          play.addEventListener('click', () => showAudioPlayer(play, file));
          row.append(play);
          const transcribe = document.createElement('button');
          transcribe.type = 'button';
          transcribe.className = 'btn btn-sm';
          transcribe.textContent = 'تفريغ آلي بالعربية';
          transcribe.dataset.transcribe = '';
          const feedback = document.createElement('p');
          feedback.className = 'small-copy';
          feedback.setAttribute('role', 'status');
          voice.button = transcribe;
          voice.transcribe = async () => {
            if (transcriptionJobs.size || !row.isConnected) return;
            const controller = new AbortController();
            transcriptionJobs.set(transcribe, controller);
            transcribe.disabled = true;
            input.readOnly = true;
            updateVoiceCounts();
            invalidateSummary();
            feedback.textContent = 'جارٍ التفريغ على هذا الجهاز…';
            try {
              const result = await requestApi('/api/whatsapp/transcription', {
                method: 'POST',
                headers: { 'Content-Type': 'audio/ogg' },
                body: file,
                signal: controller.signal
              });
              if (!row.isConnected) return;
              input.value = result.transcript.slice(0, input.maxLength);
              feedback.textContent = 'راجع النص قبل اعتماده.' +
                (result.transcript.length > input.maxLength ? ' بلغ النص الحد الأقصى للحقل.' : '');
              invalidateSummary();
            } catch (error) {
              if (!controller.signal.aborted) feedback.textContent = error.message;
            } finally {
              transcriptionJobs.delete(transcribe);
              input.readOnly = false;
              if (row.isConnected) updateVoiceCounts();
            }
          };
          transcribe.addEventListener('click', () => {
            if (!bulkRunning && (!input.value.trim() || window.confirm('استبدال التفريغ الحالي؟'))) {
              voice.transcribe().finally(() => { if (row.isConnected && sender.value) prepareReview(canSummarize); });
            }
          });
          row.append(transcribe, feedback);
        }
        transcripts.append(row);
      }
      refreshTranscriptionButtons();
    }

    panel.addEventListener('change', event => {
      if (event.target.matches('[data-chat], [data-order]')) clearPreview();
      if (event.target === mediaInput && parsed) {
        selectedMedia = Array.from(mediaInput.files);
        showAudioChoices();
      }
      if (event.target === sender || event.target === mediaInput) {
        invalidateSummary();
        scheduleAutomaticReview();
      }
    });
    pasteInput.addEventListener('input', () => {
      if (parsed?.pasted) clearPreview();
    });
    transcripts.addEventListener('input', () => {
      invalidateSummary();
      updateVoiceCounts();
    });
    async function transcribeAvailable() {
      if (bulkRunning || transcriptionJobs.size) return;
      const pending = [...voices.values()].filter(voice => voice.file && !voice.input.value.trim());
      if (!pending.length) return;
      bulkRunning = true;
      mediaInput.disabled = true;
      chatInput.disabled = true;
      voiceOnly.disabled = true;
      sender.disabled = true;
      find('[data-read-paste]').disabled = true;
      find('[data-read-chat]').disabled = true;
      find('[data-order]').disabled = true;
      let processedBytes = 0;
      let processedMs = 0;
      const totalBytes = pending.reduce((size,voice)=>size+voice.file.size,0);
      try {
        for (const [index, voice] of pending.entries()) {
          if (!panel.isConnected) break;
          bulk.textContent = 'جارٍ تفريغ التسجيل ' + (index + 1) + ' من ' + pending.length;
          const timeLeft = processedBytes ? Math.ceil(processedMs/processedBytes*(totalBytes-processedBytes)/1000) : 0;
          progress('تفريغ التسجيل '+(index+1)+' من '+pending.length+' · المتبقي بعد هذا التسجيل '+(pending.length-index-1),index,pending.length);
          if (timeLeft) find('[data-analysis-elapsed]').textContent = 'التقدير للتفريغ نحو '+timeLeft+' ثانية';
          updateVoiceCounts();
          if (voice.input.value.trim()) continue;
          const started = Date.now();
          await voice.transcribe();
          if (voice.input.value.trim()) {
            processedBytes += voice.file.size;
            processedMs += Date.now()-started;
          }
        }
      } finally {
        bulkRunning = false;
        mediaInput.disabled = false;
        chatInput.disabled = false;
        voiceOnly.disabled = false;
        sender.disabled = false;
        find('[data-read-paste]').disabled = false;
        find('[data-read-chat]').disabled = false;
        find('[data-order]').disabled = false;
        bulk.textContent = 'تفريغ التسجيلات المتاحة';
        updateVoiceCounts();
      }
    }
    bulk.addEventListener('click', async () => {
      clearTimeout(automaticTimer);
      await transcribeAvailable();
      if (panel.isConnected && sender.value) await prepareReview(canSummarize);
    });

    function showParsedChat(chat) {
      parsed = chat;
      sender.replaceChildren(new Option('اختر المرسل', ''));
      for (const name of new Set(parsed.messages.map(message => message.sender).filter(Boolean))) {
        sender.add(new Option(name, name));
      }
      const uniqueSender = sender.options.length === 2;
      if (uniqueSender) sender.selectedIndex = 1;
      sender.closest('label').hidden = Boolean(parsed.pasted || parsed.standaloneAudio);
      mediaInput.closest('label').hidden = Boolean(parsed.pasted || parsed.standaloneAudio);
      find('[data-archive]').closest('label').hidden = Boolean(parsed.standaloneAudio);
      mode.hidden = parsed.pasted === true;
      showAudioChoices();
      status.textContent = parsed.pasted ? '' : 'عدد الرسائل ' + parsed.messages.length +
        ' · وسائط لم تدخل في التصدير ' + parsed.messages.filter(message => message.mediaOmitted).length;
      review.hidden = false;
      find('[data-retry-panel]').hidden = !(canSummarize || canTranscribe);
      scheduleAutomaticReview();
    }

    voiceOnly.addEventListener('change', () => {
      if (!voiceOnly.files.length || bulkRunning) return;
      clearPreview();
      try {
        const files = Array.from(voiceOnly.files);
        const audio = parseStandaloneWhatsAppAudio(files);
        selectedMedia = files;
        showParsedChat(audio);
      } catch (error) {
        status.textContent = error.message;
      } finally {
        voiceOnly.value = '';
      }
    });

    find('[data-read-paste]').addEventListener('click', () => {
      if (bulkRunning) return;
      clearPreview();
      try {
        showParsedChat(parsePastedWhatsAppText(pasteInput.value));
        sender.value = parsed.messages[0].sender;
        scheduleAutomaticReview();
      } catch (error) {
        status.textContent = error.message;
        pasteInput.focus();
      }
    });

    find('[data-read-chat]').addEventListener('click', async event => {
      const button = event.currentTarget;
      clearPreview();
      const file = chatInput.files[0];
      const order = find('[data-order]').value;
      if (!file || file.size > 2_000_000) {
        status.textContent = 'اختر ملف نص حجمه لا يتجاوز 2 ميغابايت.';
        return;
      }
      button.disabled = true;
      try {
        const raw = await file.text();
        if (!form.isConnected || file !== chatInput.files[0] || order !== find('[data-order]').value) return;
        if (!parsed) showParsedChat(parseWhatsAppExport(raw, { dateOrder: order }));
      } catch (error) {
        status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });

    function readSummaryInput() {
      if (!parsed || bulkRunning || [...transcriptionJobs.keys()].some(button => panel.contains(button))) {
        status.textContent = 'انتظر اكتمال التفريغ قبل معاينة الملخص.';
        return null;
      }
      if (!sender.value) {
        status.textContent = 'اختر مرسل الشكوى أو الاستفسار.';
        sender.focus();
        return null;
      }
      return Object.fromEntries([...voices].map(([id, voice]) => [id, voice.input.value]));
    }

    function renderReviewSources(suggestion, textByMessage) {
      const sources = find('[data-field-sources]');
      const buttons = find('[data-source-buttons]');
      const preview = find('[data-source-preview]');
      const audio = find('[data-source-audio]');
      const fields = [
        ['name','مصدر الاسم'], ['phone','مصدر الهاتف'], ['reference','مصدر رقم المعاملة'],
        ['lastReply','آخر رسالة للطرف الآخر']
      ];
      const messages = new Map(parsed.messages.map(message => [message.id, message]));
      const senderMessage = parsed.messages.find(message => message.sender === sender.value);
      buttons.replaceChildren();
      audio.replaceChildren();
      preview.hidden = true;
      for (const [field, label] of fields) {
        const sourceId = suggestion.sourceIds[field];
        const nameFromSender = field === 'name' && !sourceId && find('[data-review-name]').value;
        const fromSender = nameFromSender || (field === 'phone' && suggestion.phone === sender.value);
        const message = nameFromSender ? senderMessage : messages.get(sourceId);
        if (!message) continue;
        const file = voices.get(message.id)?.file;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-sm';
        button.dataset.reviewSource = field;
        button.textContent = label;
        button.addEventListener('click', () => {
          const sourceLabel = fromSender ? label + ' في بيانات المرسل' : label;
          find('[data-source-meta]').textContent = [sourceLabel, message.sender, message.date || message.dateRaw, message.timeRaw].filter(Boolean).join(' · ');
          const originalText = message.audio ? textByMessage[message.id] || 'لا يوجد تفريغ لهذا التسجيل.' : message.text;
          find('[data-source-text]').textContent = fromSender ? message.sender : originalText;
          audio.replaceChildren();
          if (file && !fromSender) {
            const play = document.createElement('button');
            play.type = 'button';
            play.className = 'btn btn-sm';
            play.textContent = 'تشغيل التسجيل الأصلي';
            play.addEventListener('click', () => showAudioPlayer(play, file));
            audio.append(play);
          }
          preview.hidden = false;
          preview.focus();
        });
        buttons.append(button);
      }
      sources.hidden = !buttons.childElementCount;
    }

    function showSummary(suggestion, textByMessage, modelResult) {
      proposal = suggestion;
      const title = modelResult?.title || suggestion.summary.split(/\r?\n/, 1)[0].trim();
      find('[data-summary-title]').value = title.length > 180 ? title.slice(0, 179) + '…' : title;
      find('[data-summary]').value = suggestion.details;
      find('[data-review-name]').value = suggestion.name ||
        (!parsed.pasted && !parsed.standaloneAudio && !suggestion.phone ? sender.value.slice(0,120) : '');
      find('[data-review-phone]').value = suggestion.phone || '';
      find('[data-review-reference]').value = suggestion.reference || '';
      renderReviewSources(suggestion, textByMessage);
      const important = find('[data-important]');
      const points = $('ul', important);
      points.replaceChildren();
      for (const point of suggestion.points) {
        const item = document.createElement('li');
        item.dataset.speaker = point.role;
        item.textContent = (point.role === 'citizen' ? 'مقدم الطلب' : 'الطرف الآخر') + ' · ' + point.text;
        points.append(item);
      }
      important.hidden = !points.childElementCount;
      find('[data-transcript-archive-label]').hidden = !Object.values(textByMessage).some(text => text.trim());
      find('[data-transcript-archive]').checked = false;
      const evidencePanel = find('[data-summary-evidence]');
      const evidenceList = $('ol', evidencePanel);
      evidenceList.replaceChildren();
      for (const row of modelResult?.evidence || []) {
        const item = document.createElement('li');
        item.textContent = '#' + row.id + ' · ' +
          (row.role === 'citizen' ? 'مقدم الطلب' : 'الطرف الآخر') +
          (row.source === 'voice' ? ' · تفريغ صوتي' : '') + ' · ' + row.text;
        evidenceList.append(item);
      }
      evidencePanel.hidden = !evidenceList.childElementCount;
      evidencePanel.open = false;
      const meta = [
        modelResult ? 'ملخص بالنموذج المحلي' : 'مقتطفات من الرسائل',
        suggestion.suggestedType && 'النوع المقترح: ' + intakeTypes[suggestion.suggestedType],
        suggestion.firstVisibleDate && 'أول رسالة ظاهرة للمرسل: ' + suggestion.firstVisibleDate,
        modelResult?.voiceCount && 'تفريغات أُرسلت للنموذج: ' + modelResult.voiceCount,
        suggestion.untranscribedAudio.length && 'تسجيلات دون نص: ' + suggestion.untranscribedAudio.length + '؛ مضمونها غير متاح للملخص',
        modelResult?.limited && 'عُرض للنموذج '+modelResult.sampleCount+' من '+modelResult.availableCount+' مقطع نصي',

        parsed.pasted && 'أدخل اسم مقدم الطلب وتاريخ التواصل إذا كانا معروفين.',
        !suggestion.summary && 'اكتب الملخص يدويًا إذا كان الطلب واردًا بالصوت فقط.'
      ].filter(Boolean);
      find('[data-summary-meta]').textContent = meta.join(' · ');
      summaryReview.hidden = false;
      status.textContent = '';
    }

    find('[data-preview-chat]').addEventListener('click', () => {
      const textByMessage = readSummaryInput();
      if (!textByMessage) return;
      clearTimeout(automaticTimer);
      invalidateSummary();
      const suggestion = summarizeWhatsAppExport(parsed, { citizenSender: sender.value, transcripts: textByMessage });
      showSummary(suggestion, textByMessage);
    });

    function scheduleAutomaticReview() {
      clearTimeout(automaticTimer);
      const chat = parsed;
      const citizen = sender.value;
      if (!chat || !citizen) return;
      automaticTimer = setTimeout(async () => {
        await toolsReady;
        if (parsed !== chat || sender.value !== citizen || !panel.isConnected) return;
        find('[data-retry-panel]').hidden = !(canSummarize || canTranscribe);
        if (canTranscribe) await transcribeAvailable();
        if (parsed !== chat || sender.value !== citizen || !panel.isConnected) return;
        await prepareReview(canSummarize);
      }, 350);
    }

    async function prepareReview(useModel, thorough = false) {
      const textByMessage = readSummaryInput();
      if (!textByMessage || summaryJobs.has(smart)) return;
      const suggestion = summarizeWhatsAppExport(parsed, { citizenSender: sender.value, transcripts: textByMessage });
      if (!useModel) {
        showSummary(suggestion, textByMessage);
        finishProgress(suggestion.summary?'المقتطفات جاهزة للمراجعة':'يمكنك كتابة التفريغ أو الملخص للمراجعة');
        return;
      }
      const context = makeWhatsAppSummaryContext(parsed, sender.value, textByMessage);
      if (!context.messages.length) {
        showSummary(suggestion, textByMessage);
        finishProgress('بانتظار تفريغ أو نص من مقدم الطلب');
        status.textContent = 'لا يوجد نص من مقدم الطلب لتلخيصه. فرّغ تسجيلاته أولًا أو اكتب ملخصًا يدويًا.';
        return;
      }
      const controller = new AbortController();
      summaryJobs.set(smart, controller);
      smart.disabled = true;
      const apply = find('[data-apply-chat]');
      apply.disabled = true;
      const label = thorough ? 'مراجعة الملخص ومطابقة الأرقام' : 'تلخيص المحادثة';
      progress(label+' · المرحلة الأخيرة');
      smart.textContent = 'جارٍ التلخيص على هذا الجهاز…';
      status.textContent = '';
      try {
        const { summary } = await requestApi('/api/whatsapp/summary', {
          method: 'POST',
          body: JSON.stringify({ messages:context.messages, ...(thorough?{review:true,correction:find('[data-retry-note]').value}:{}) }),
          signal: controller.signal
        });
        if (controller.signal.aborted || !panel.isConnected) return;
        suggestion.details = [
          ['المشكلة',summary.problem], ['الطلب',summary.request], ['آخر متابعة',summary.followUp], ['خطوة متابعة مذكورة',summary.nextStep]
        ].filter(([, text]) => text).map(([label, text]) => label + '\n' + text).join('\n\n');
        const cited = new Set(summary.evidenceIds);
        showSummary(suggestion, textByMessage, {
          title: summary.title,
          evidence: context.messages.filter(row => cited.has(row.id)),
          voiceCount: context.messages.filter(row => row.source === 'voice').length,
          limited:context.limited,
          sampleCount:context.messages.length,
          availableCount:context.availableCount
        });
        finishProgress('الملخص جاهز للمراجعة');
      } catch (error) {
        if (!controller.signal.aborted && panel.isConnected) {
          if (!thorough || !proposal) showSummary(suggestion, textByMessage);
          finishProgress('تعذّر التحليل الآلي · يمكنك إعادة المحاولة');
          status.textContent = error.message;
        }
      } finally {
        summaryJobs.delete(smart);
        apply.disabled = false;
        smart.disabled = false;
        if (controller.signal.aborted && panel.isConnected) finishProgress();
        smart.textContent = 'تلخيص بالنموذج المحلي';
      }
    }
    smart.addEventListener('click', () => {
      clearTimeout(automaticTimer);
      prepareReview(true);
    });

    retry.addEventListener('click', async () => {
      if (bulkRunning || summaryJobs.has(smart) || !parsed || !sender.value) return;
      clearTimeout(automaticTimer);
      retry.disabled = true;
      const chat = parsed;
      const previous = proposal;
      try {
        if (canTranscribe) await transcribeAvailable();
        if (!panel.isConnected || parsed !== chat) return;
        if (previous && !proposal) {
          proposal = previous;
          summaryReview.hidden = false;
        }
        await prepareReview(canSummarize,true);
      } finally {
        retry.disabled = false;
      }
    });

    find('[data-apply-chat]').addEventListener('click', () => {
      if (!proposal || intakeSavePending) return;
      intakeCollectVisible();
      const data = intakeWizard.data;
      const edited = find('[data-summary]').value.trim();
      const title = (find('[data-summary-title]').value.trim() || edited.split(/\r?\n/, 1)[0]).replace(/\s+/g, ' ').trim();
      if (!String(data.cSummary || '').trim() && !title) {
        status.textContent = 'اكتب ملخصًا للطلب قبل نقله إلى النموذج.';
        find('[data-summary]').focus();
        return;
      }
      const files = Array.from(mediaChosen.querySelectorAll('input:checked'),
        input => selectedMedia[Number(input.dataset.mediaIndex)]).filter(Boolean);
      if (!parsed.standaloneAudio && find('[data-archive]').checked) {
        const original = parsed.pasted ? new File([pasteInput.value], 'رسالة-واتساب.txt', { type: 'text/plain' }) :
          chatInput.files[0];
        files.push(new File([original], original.name, { type: 'text/plain', lastModified: original.lastModified }));
      }
      if (find('[data-transcript-archive]').checked) {
        const voices = new Map(parsed.messages.filter(message => message.audio).map(message => [message.id, message]));
        const fullText = Array.from(transcripts.querySelectorAll('textarea')).filter(field => field.value.trim())
          .map(field => {
            const message = voices.get(Number(field.dataset.messageId));
            return [message.date || message.dateRaw, message.timeRaw, message.sender,
              message.attachmentName || 'تسجيل', '\n' + field.value.trim()].join(' · ');
          }).join('\n\n');
        const transcriptFile = new File([fullText], 'تفريغ-واتساب.txt', { type: 'text/plain' });
        if (!isAttachableFile(transcriptFile)) {
          status.textContent = 'ملف التفريغ الكامل يتجاوز الحد المسموح. أزل تحديد إرفاقه أو اختصر النص.';
          return;
        }
        files.push(transcriptFile);
      }
      const allFiles = mergeIntakeFiles(intakeWizard.files, files);
      if (allFiles.length > 5) {
        status.textContent = 'يسمح السجل بخمسة مرفقات. أزل تحديد بعض الملفات ثم حاول مجددًا.';
        return;
      }
      const reference = find('[data-review-reference]').value.trim();
      const details = [data.cDetails?.trim(), reference && 'رقم المعاملة أو الطلب ' + reference, edited].filter(Boolean);
      const combined = Array.from(new Set(details)).join('\n\n');
      if (combined.length > 10000) {
        status.textContent = 'التفاصيل تتجاوز 10000 حرف. اختصر الملخص قبل نقله.';
        return;
      }
      if (proposal.suggestedType && !String(data.cSummary || '').trim()) intakeWizard.recordType = proposal.suggestedType;
      if (!String(data.cSummary || '').trim()) data.cSummary = title.length > 180 ? title.slice(0, 179) + '…' : title;
      data.cDetails = combined;
      data.cSource = 'whatsapp';
      data.cName ||= find('[data-review-name]').value.trim();
      data.cPhone ||= find('[data-review-phone]').value.trim();
      data.cFirstContactDate = intakeWizard.firstContactEdited ? data.cFirstContactDate : proposal.firstVisibleDate || '';
      intakeWizard.whatsappImported = true;
      intakeWizard.files = allFiles;
      renderIntakeWizard();
      $('#intakeAdditional')?.setAttribute('open', '');
      saveComplaintDraft();
      notify('راجع معلومات واتساب والمرفقات ثم احفظ السجل.');
    });
  }

  window.addEventListener('complaints:created', async (event) => {
    const id = event.detail && event.detail.id;
    const files = Array.isArray(event.detail?.files) ? event.detail.files : [];
    if (!id || !files.length) return;
    let uploaded = false;
    try {
      const saved = await window.__uploadAttachments?.(id, files);
      uploaded = saved?.length === files.length;
      if (uploaded) notify('تم رفع ' + saved.length + ' مرفق للسجل ' + id);
      else notify('تم إنشاء الشكوى لكن لم تكتمل المرفقات. افتح تفاصيلها لإعادة الرفع.', 'error');
    } catch (error) {
      notify('تعذر رفع مرفقات السجل ' + id + ': ' + error.message, 'error');
    } finally {
      event.detail.onAttachmentsSettled?.(uploaded);
    }
  });

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function injectIntoDetail() {
    const host = document.querySelector('#complaint-attachments');
    if (!host || $('#detailAttachPanel')) return;

    const idEl =
      document.querySelector('.complaint-page .ticket-id bdi') ||
      document.querySelector('.complaint-page .ticket-id') ||
      document.querySelector('.detail-pane .ticket-id');
    const complaintId = idEl ? idEl.textContent.trim() : null;

    const box = document.createElement('div');
    box.id = 'detailAttachPanel';
    box.className = 'attach-panel';
    box.innerHTML = `
      <div class="attach-panel-head">
        <span class="attach-panel-title">الملفات المرفقة</span>
        <button type="button" class="btn btn-sm" id="detailExcelBtn" title="تصدير Excel">Excel</button>
      </div>
      <div id="detailAttachList" class="attach-list"><span class="small-copy">جاري التحميل…</span></div>
      <div class="attach-dropzone compact">
        <input type="file" id="detailAttachInput" class="attach-input-hidden" multiple
          accept=".pdf,.jpg,.jpeg,.png,.webp,.gif,.doc,.docx,.xls,.xlsx,.txt,.csv,.opus,.ogg">
        <button type="button" class="btn btn-sm" id="detailAttachPick">اختيار ملفات</button>
        <button type="button" class="btn btn-sm btn-primary" id="detailAttachBtn">رفع</button>
      </div>
    `;
    host.appendChild(box);

    if (complaintId) {
      await refreshAttachmentList(complaintId);
      $('#detailExcelBtn')?.addEventListener('click', () => exportSingle(complaintId));
    } else {
      const list = $('#detailAttachList');
      if (list) list.innerHTML = '<span class="small-copy">تعذر تحديد رقم الشكوى.</span>';
    }

    const input = $('#detailAttachInput');
    $('#detailAttachPick')?.addEventListener('click', () => input?.click());
    $('#detailAttachBtn')?.addEventListener('click', async () => {
      if (!input || !input.files || !input.files.length) {
        notify('اختر ملفاً واحداً على الأقل.', 'error');
        return;
      }
      const id = (
        document.querySelector('.complaint-page .ticket-id bdi') ||
        document.querySelector('.complaint-page .ticket-id') ||
        {}
      ).textContent?.trim();
      if (!id || !window.__uploadAttachments) {
        notify('تعذر تحديد رقم الشكوى.', 'error');
        return;
      }
      const btn = $('#detailAttachBtn');
      if (btn) {
        btn.disabled = true;
        btn.classList.add('is-loading');
      }
      try {
        const saved = await window.__uploadAttachments(id, input.files);
        if (saved && saved.length) {
          input.value = '';
          await refreshAttachmentList(id);
        }
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.classList.remove('is-loading');
        }
      }
    });
  }

  async function refreshAttachmentList(complaintId) {
    const list = $('#detailAttachList');
    if (!list) return;
    try {
      const res = await fetch('/api/attachments/by-complaint/' + encodeURIComponent(complaintId), {
        credentials: 'same-origin'
      });
      if (!res.ok) {
        list.innerHTML = '<span class="small-copy">لا توجد مرفقات أو تعذر التحميل.</span>';
        return;
      }
      const data = await res.json();
      const items = data.attachments || [];
      if (!items.length) {
        list.innerHTML = '<span class="small-copy">لا توجد مرفقات بعد.</span>';
        return;
      }
      list.innerHTML = items
        .map((a) => {
          const name = a.originalName || a.storedName;
          const size = a.size ? Math.round(a.size / 1024) + ' ك.ب' : '';
          const preview=/^image\/(jpeg|png|webp|gif)$/.test(a.mime||'')||a.mime==='application/pdf';
          const audio = /\.(opus|ogg)$/i.test(a.storedName);
          const audioButton = audio ? '<button type="button" class="btn btn-sm" data-play-attachment="' +
            escapeHtml(a.storedName) + '">تشغيل ' + escapeHtml(name) + '</button>' : '';
          return audioButton + (preview?`<button type="button" class="attach-chip" data-action="attachment-preview" data-file="${escapeHtml(a.storedName)}" data-name="${escapeHtml(name)}" data-mime="${escapeHtml(a.mime)}">معاينة ${escapeHtml(name)} <small>${size}</small></button>`:'')+
            `<a class="attach-chip link" href="/api/attachments/${encodeURIComponent(a.storedName)}" target="_blank" rel="noopener">تنزيل ${escapeHtml(name)} <small>${size}</small></a> <button class="btn btn-sm" type="button" data-action="owner-attachment-delete" data-id="${escapeHtml(complaintId)}" data-file="${escapeHtml(a.storedName)}">حذف</button>`;
        })
        .join('');
      for (const button of list.querySelectorAll('[data-play-attachment]')) {
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            const response = await fetch('/api/attachments/' + encodeURIComponent(button.dataset.playAttachment));
            if (!response.ok) throw new Error();
            showAudioPlayer(button, await response.blob());
          } catch {
            notify('تعذر تشغيل التسجيل.', 'error');
            button.disabled = false;
          }
        });
      }
    } catch {
      list.innerHTML = '<span class="small-copy">تعذر تحميل قائمة المرفقات.</span>';
    }
  }

  async function exportSingle(complaintId) {
    try {
      notify('جاري تصدير الشكوى…');
      const res = await fetch('/api/export/xlsx/' + encodeURIComponent(complaintId), {
        credentials: 'same-origin'
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'تعذر التصدير');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'شكوى-' + complaintId + '.xlsx';
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      notify('تم تصدير تفاصيل الشكوى Excel.');
    } catch (err) {
      notify(err.message || 'فشل التصدير', 'error');
    }
  }

  console.info('[attachments-ui-bridge] compact dropzone ready');
})();
