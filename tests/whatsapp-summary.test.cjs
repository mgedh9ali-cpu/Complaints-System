'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseWhatsAppExport, makeWhatsAppSummaryContext } = require('../lib/whatsapp-import');
const { createLocalSummarizer } = require('../modules/whatsapp/summary');

const modelInfo = { model_info: { 'general.architecture': 'qwen3' } };
const rows = [
  { id: 1, role: 'citizen', source: 'voice', text: 'طلبت بيان سبب تأخر المعاملة 412.' },
  { id: 3, role: 'other', source: 'text', text: 'طلب المكتب رقم المعاملة للمتابعة.' }
];

test('includes reviewed voice text and latest reply, without sending names or media placeholders', () => {
  const parsed = parseWhatsAppExport([
    '28/11/2026, 10:00 - الاسم الأول: السلام عليكم',
    '28/11/2026, 10:05 - الاسم الأول: PTT-20261128-WA0001.opus (file attached)',
    '28/11/2026, 10:06 - الاسم الأول: <Media omitted>',
    '28/11/2026, 10:07 - المكتب: أرسل رقم المعاملة للمتابعة.'
  ].join('\n'));
  const result = makeWhatsAppSummaryContext(parsed, 'الاسم الأول', { 2: rows[0].text });
  assert.deepEqual(result.messages, [
    { ...rows[0], id: 2 },
    { ...rows[1], id: 4, text: 'أرسل رقم المعاملة للمتابعة.' }
  ]);
  assert.equal(result.limited, false);
  assert.deepEqual(makeWhatsAppSummaryContext(parsed, 'الاسم الأول', {}).messages, []);
});

test('limits context, keeping initial issue and latest office update', () => {
  const messages = Array.from({ length: 150 }, (_, n) => ({
    id: n + 1, sender: n % 2 ? 'office' : 'citizen', text: String(n) + 'ن'.repeat(1900)
  }));
  const { messages: input, limited } = makeWhatsAppSummaryContext({ messages }, 'citizen', {});
  assert.equal(limited, true);
  assert.ok(input.length <= 120);
  assert.ok(input.reduce((sum, row) => sum + row.text.length, 0) <= 24000);
  assert.ok(input.every(row => row.text.length <= 1000));
  assert.equal(input[0].id, 1);
  assert.equal(input.at(-1).id, 150);
});

test('requests structured Arabic synthesis from a verified local model', async () => {
  const draft = {
    title: 'تأخر معاملة', problem: 'أفاد مقدم الطلب بتأخر المعاملة 412.',
    request: 'بيان سبب التأخر.', followUp: 'طلب المكتب رقم المعاملة للمتابعة.', evidenceIds: [1, 3]
  };
  const calls = [];
  const service = createLocalSummarizer({
    model: 'qwen3:4b',
    request: async (path, body, signal) => {
      calls.push(path);
      assert.equal(body.model, 'qwen3:4b');
      assert.equal(signal.aborted, false);
      if (path === '/api/show') return modelInfo;
      assert.deepEqual(JSON.parse(body.messages[1].content), { messages: rows });
      assert.equal(body.format.type, 'object');
      assert.equal(body.think, false);
      return { message: { content: JSON.stringify(draft) }, done: true, done_reason: 'stop' };
    }
  });
  assert.deepEqual(await service.summarize(rows), { status: 200, summary: draft });
  assert.deepEqual(calls, ['/api/show', '/api/chat']);
});

test('rejects remote models before providing messages and rejects fabricated evidence references', async () => {
  const calls = [];
  const remote = createLocalSummarizer({
    model: 'qwen3:8b',
    request: async path => { calls.push(path); return { ...modelInfo, remote_host: 'remote' }; }
  });
  assert.equal((await remote.summarize(rows)).status, 503);
  assert.deepEqual(calls, ['/api/show']);
  const malformed = createLocalSummarizer({
    model: 'qwen3:4b',
    request: async path => path === '/api/show' ? modelInfo : {
      done: true, done_reason: 'stop', message: {
        content: JSON.stringify({ title: 'عنوان', problem: 'موضوع', request: '', followUp: '', evidenceIds: [99] })
      }
    }
  });
  assert.equal((await malformed.summarize(rows)).status, 503);
  assert.equal((await malformed.summarize([rows[1], rows[0]])).status, 400);
  assert.equal((await createLocalSummarizer({ model: 'qwen3:cloud' }).summarize(rows)).status, 503);
});

test('drops a model-generated follow-up when the conversation contains only the citizen', async () => {
  const draft = {
    title: 'موعد المراجعة', problem: 'يريد معرفة موعد المراجعة.',
    request: 'معرفة متى يمكنه الحضور.', followUp: 'أفاد المكتب بأنه يمكنه الحضور.', evidenceIds: [1]
  };
  const service = createLocalSummarizer({
    model: 'qwen3:4b',
    request: async path => path === '/api/show' ? modelInfo : {
      done: true, done_reason: 'stop', message: { content: JSON.stringify(draft) }
    }
  });
  const result = await service.summarize([{ id: 1, role: 'citizen', source: 'text', text: 'إيمتى فيني راجع؟' }]);
  assert.deepEqual(result, { status: 200, summary: { ...draft, followUp: '' } });
});

test('explains Syrian phrases to the model while preserving the original message and its reference', async () => {
  const messages = [{ id: 7, role: 'citizen', source: 'voice',
    text: 'لهلق ما حدا رد. بدي أعرف وين وصل طلبي، وإيمتى فيني راجع؟' }];
  const service = createLocalSummarizer({
    model: 'qwen3:4b',
    request: async (path, body) => {
      if (path === '/api/show') return modelInfo;
      const [row] = JSON.parse(body.messages[1].content).messages;
      assert.equal(row.text, messages[0].text);
      assert.equal(row.id, 7);
      assert.match(row.clarifiedText, /لم أتلق ردًا حتى الآن/);
      assert.match(row.clarifiedText, /معرفة حالة الطلب/);
      assert.match(row.clarifiedText, /متى يمكنني المراجعة/);
      return { done: true, done_reason: 'stop', message: { content: JSON.stringify({
        title: 'متابعة طلب', problem: 'لم يتلق ردًا.', request: 'معرفة حالة الطلب.', followUp: '', evidenceIds: [7]
      }) } };
    }
  });
  assert.equal((await service.summarize(messages)).status, 200);
});

test('an explicit retry uses the configured local review model and supports grounded next steps', async () => {
  const sample = [
    {id:1,role:'citizen',source:'text',text:'معاملتي رقم ٧٤٢'},
    {id:2,role:'other',source:'text',text:'أرسل نسخة من الإيصال لمتابعة المعاملة'}
  ];
  const service=createLocalSummarizer({model:'qwen3:4b',reviewModel:'qwen3:8b',request:async (path,body)=>{
    assert.equal(body.model,'qwen3:8b');
    if(path==='/api/show')return modelInfo;
    assert.match(body.messages[0].content,/طابق الأرقام/);
    assert.equal(JSON.parse(body.messages[1].content).operatorNote,'دقق بالرقم ٧٤٢');
    return {done:true,done_reason:'stop',message:{content:JSON.stringify({
      title:'متابعة المعاملة',problem:'يريد متابعة المعاملة ٧٤٢',request:'متابعة الطلب',
      followUp:'طلب المكتب الإيصال',nextStep:'إرسال نسخة من الإيصال',evidenceIds:[1,2]
    })}};
  }});
  const result=await service.summarize(sample,undefined,{review:true,correction:'دقق بالرقم ٧٤٢'});
  assert.equal(result.summary.nextStep,'إرسال نسخة من الإيصال');
});

test('a number absent from the reviewed messages is rejected instead of being saved in the proposed summary', async () => {
  const service=createLocalSummarizer({model:'qwen3:4b',request:async path=>path==='/api/show'?modelInfo:{
    done:true,done_reason:'stop',message:{content:JSON.stringify({
      title:'معاملة 7429',problem:'طلب متابعة.',request:'استفسار',followUp:'',evidenceIds:[1]
    })}
  }});
  const result=await service.summarize([{id:1,role:'citizen',source:'text',text:'أريد متابعة المعاملة ٧٤٢'}]);
  assert.equal(result.status,503);
});
