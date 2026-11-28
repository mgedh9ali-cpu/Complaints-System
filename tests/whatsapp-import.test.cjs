'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {parseWhatsAppExport, summarizeWhatsAppExport} = require('../lib/whatsapp-import');
const raw = [
  '28/11/2026, 10:30 - +963999000000: السلام عليكم',
  '28/11/2026, 10:31 - +963999000000: لدي شكوى بشأن تأخير المعاملة',
  'تفاصيل إضافية',
  '28/11/2026, 10:32 - المكتب: تم الاستلام',
  '28/11/2026, 10:33 - +963999000000: PTT-20261128-WA0001.opus (file attached)',
  '28/11/2026, 10:34 - +963999000000: <Media omitted>'
].join('\n');
test('parses multiline exports, identifies voice notes and missing media',()=>{
  const p=parseWhatsAppExport(raw);
  assert.equal(p.messages.length,5);
  assert.equal(p.firstVisibleDate,'2026-11-28');
  assert.match(p.messages[1].text,/تفاصيل إضافية/);
  assert.equal(p.messages[3].audio,true);
  assert.equal(p.messages[4].mediaOmitted,true);
});
test('summarizes citizen evidence only and flags untranscribed voice',()=>{
  const p=parseWhatsAppExport(raw);
  const s=summarizeWhatsAppExport(p,{citizenSender:'+963999000000'});
  assert.equal(s.suggestedType,'complaint');
  assert.deepEqual(s.untranscribedAudio,[4]);
  assert.deepEqual(s.omittedMedia,[5]);
  assert.doesNotMatch(s.summary,/تم الاستلام/);
  assert.equal(s.requiresReview,true);
});
test('incorporates supplied transcripts without inventing missing information',()=>{
  const s=summarizeWhatsAppExport(parseWhatsAppExport(raw),{citizenSender:'+963999000000',transcripts:{4:'راجعت الدائرة مرتين'}});
  assert.match(s.summary,/راجعت الدائرة مرتين/);
  assert.deepEqual(s.untranscribedAudio,[]);
  assert.equal(s.evidence.find(e=>e.id===4).source,'transcript');
});
test('supports Arabic digits and bracketed dates, rejects unknown input',()=>{
  const p=parseWhatsAppExport('[٢٨/١١/٢٠٢٦، ١٠:٣٠ ص] مواطن: استفسار عن موعد');
  assert.equal(p.firstVisibleDate,'2026-11-28');
  assert.equal(p.messages[0].text,'استفسار عن موعد');
  assert.throws(()=>parseWhatsAppExport('not an export'));
  assert.throws(()=>summarizeWhatsAppExport(p));
});

test('matches iOS voice references and explicit omitted audio without mislabeling conversation text', () => {
  const parsed = parseWhatsAppExport([
    '[28/11/2026, 10:34:01] مواطن: <attached: 00000009-AUDIO-2026-11-28-10-34-01.opus>',
    '[28/11/2026, 10:34:02] المكتب: audio omitted',
    '[28/11/2026, 10:34:03] مواطن: ظهر نص <Media omitted> على الشاشة'
  ].join('\n'));
  assert.equal(parsed.messages[0].attachmentName, '00000009-AUDIO-2026-11-28-10-34-01.opus');
  assert.equal(parsed.messages[0].audio, true);
  assert.equal(parsed.messages[1].audio, true);
  assert.equal(parsed.messages[2].mediaOmitted, false);
  const result = summarizeWhatsAppExport(parsed, {
    citizenSender: 'مواطن', transcripts: { 1: 'قدمت الطلب من أسبوع', 2: 'أرسل رقم الطلب' }
  });
  assert.match(result.summary, /قدمت الطلب من أسبوع/);
  assert.doesNotMatch(result.summary, /أرسل رقم الطلب/);
  assert.match(result.details, /مقتطفات من الطرف الآخر\nأرسل رقم الطلب/);
  assert.deepEqual(result.untranscribedAudio, []);
});

test('retains late updates and substantive voice evidence in longer chats', () => {
  const parsed = parseWhatsAppExport([
    '28/11/2026, 10:00 - مواطن: السلام عليكم',
    ...Array.from({ length: 8 }, (_, i) => '28/11/2026, 10:0' + (i + 1) + ' - مواطن: رسالة متابعة ' + i),
    '28/11/2026, 10:09 - مواطن: PTT-20261128-WA0001.opus (file attached)',
    '28/11/2026, 10:10 - مواطن: هذه آخر الملاحظات'
  ].join('\n'));
  const result = summarizeWhatsAppExport(parsed, { citizenSender: 'مواطن', transcripts: { 10: 'رقم الطلب 1234' } });
  assert.equal(result.evidence.length, 5);
  assert.match(result.summary, /رقم الطلب 1234/);
  assert.match(result.summary, /هذه آخر الملاحظات/);
  assert.doesNotMatch(result.summary, /السلام عليكم/);
});

test('pasted Syrian Arabic suggests the record type without assigning a date or phone', () => {
  const { parsePastedWhatsAppText, makeWhatsAppSummaryContext } = require('../lib/whatsapp-import');
  const cases = [
    ['يعطيكن العافية !\n\nشو الوراق اللي لازم جيبها؟', 'inquiry', 'شو الوراق اللي لازم جيبها؟'],
    ['من أسبوعين عم راجع، ولهلق ما حدا رد. بدي أعرف وين وصل طلبي.', 'complaint', 'لهلق ما حدا رد'],
    ['ما عندي شكوى. إيمتى فيني راجع؟', 'inquiry', 'إيمتى'],
    ['معكن محمد من المكتب', null, 'معكن محمد']
  ];
  for (const [text, type, quote] of cases) {
    const parsed = parsePastedWhatsAppText(text);
    const sender = parsed.messages[0].sender;
    const summary = summarizeWhatsAppExport(parsed, { citizenSender: sender });
    assert.equal(summary.suggestedType, type);
    assert.equal(summary.firstVisibleDate, null);
    assert.equal(summary.phone, null);
    assert.ok(summary.summary.includes(quote));
    assert.ok(makeWhatsAppSummaryContext(parsed, sender, {}).messages.every(row => !row.text.startsWith('يعطيكن')));
  }
  assert.throws(() => parsePastedWhatsAppText(' '));
  assert.throws(() => parsePastedWhatsAppText('س'.repeat(10001)));
});

test('a Syrian Arabic voice transcript participates in the record-type suggestion', () => {
  const parsed = parseWhatsAppExport('28/11/2026, 10:01 - مواطن: PTT-20261128-WA0001.opus (file attached)');
  const result = summarizeWhatsAppExport(parsed, {
    citizenSender: 'مواطن', transcripts: { 1: 'إيمتى بيطلع القرار؟' }
  });
  assert.equal(result.suggestedType, 'inquiry');
  assert.deepEqual(result.untranscribedAudio, []);
});

test('uses citizen voice or text for reviewed contact fields and keeps other speakers distinct', () => {
  const {parseStandaloneWhatsAppAudio} = require('../lib/whatsapp-import');
  const audio = parseStandaloneWhatsAppAudio([{name:'voice.opus',size:15}]);
  const suggestion = summarizeWhatsAppExport(audio, {citizenSender:'مقدم الطلب', transcripts:{
    1:'إسمي أحمد إبراهيم من الغوطة، رقمي ٠٩١٢٣٤٥٦٧٨، رقم المعاملة ٧٤٢، لهلق ما حدا رد'
  }});
  assert.equal(suggestion.name,'أحمد إبراهيم');
  assert.equal(suggestion.phone,'٠٩١٢٣٤٥٦٧٨');
  assert.equal(suggestion.reference,'٧٤٢');
  assert.equal(suggestion.firstVisibleDate,null);
  assert.equal(suggestion.points[0].role,'citizen');
  assert.equal(suggestion.points[0].source,'transcript');
  assert.throws(()=>parseStandaloneWhatsAppAudio([{name:'tone.wav',size:1}]));
  assert.throws(()=>parseStandaloneWhatsAppAudio([{name:'voice.opus',size:1},{name:'VOICE.opus',size:1}]));

  const conversation = parseWhatsAppExport([
    '28/11/2026, 10:30 - المواطن: شو وضع المعاملة',
    '28/11/2026, 10:35 - المكتب: رقمي 0912345678، المعاملة بانتظار المراجعة'
  ].join('\n'));
  const report = summarizeWhatsAppExport(conversation,{citizenSender:'المواطن'});
  assert.equal(report.phone,null);
  assert.equal(report.points[1].role,'other');
});

test('recognizes Syrian digit-by-digit phone dictation after an explicit phone label', () => {
  const {parsePastedWhatsAppText}=require('../lib/whatsapp-import');
  const chat=parsePastedWhatsAppText('رقمي صفر تسعة واحد تنين تلاتة أربعة وخمسة ستة سبعة تمانية. بدي اتابع');
  const result=summarizeWhatsAppExport(chat,{citizenSender:chat.messages[0].sender});
  assert.equal(result.phone,'0912345678');
  const unrelated=parsePastedWhatsAppText('رقم المعاملة 742، عندي موعد');
  assert.equal(summarizeWhatsAppExport(unrelated,{citizenSender:unrelated.messages[0].sender}).phone,null);
});

test('traces extracted contact details and the last other-party message to their original entries', () => {
  const parsed = parseWhatsAppExport([
    '28/11/2026, 10:00 - مواطن: اسمي أحمد خالد',
    '28/11/2026, 10:01 - مواطن: رقم هاتفي 0999000000',
    '28/11/2026, 10:02 - المكتب: تم الاستلام',
    '28/11/2026, 10:03 - مواطن: PTT-20261128-WA0001.opus (file attached)',
    '28/11/2026, 10:04 - المكتب: تم الاستلام'
  ].join('\n'));
  const summary = summarizeWhatsAppExport(parsed, {
    citizenSender: 'مواطن', transcripts: { 4: 'رقم المعاملة ٧٤٢' }
  });
  assert.deepEqual(summary.sourceIds, { name: 1, phone: 2, reference: 4, lastReply: 5 });
});
