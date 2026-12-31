import http from 'node:http';
import assert from 'node:assert/strict';
import { createThink, createAnswers } from '../lib/think.mjs';

const TOKEN = 'tok-bot-test';
const models = ['opencode-go/hy4-flash'];

async function boot(run, extra = {}) {
  const answers = createAnswers();
  answers.setBot('S1', 'bot-x'); answers.setModel('S1', models[0]);
  const botFor = (id) => (id === 'bot-x' ? { agent: 'bot-x', directory: 'D:/Bots/bot-x', name: 'Bot X' } : null);
  const { handler } = createThink({ generate: async () => 'Body.\nRESUMEN: plain', run, botFor, answers, token: TOKEN, models, defaultModel: models[0], ...extra });
  const srv = http.createServer(handler); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const call = (sid = 'S1') => fetch(`http://127.0.0.1:${srv.address().port}/fish/tools/think_with_opencode`, {
    method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'list my files', fish_session_id: sid }),
  }).then((r) => r.json());
  return { answers, call, close: () => srv.close() };
}

// 1. the real bot answers: it runs as its own agent in its own folder, and the answer goes to the chat
{
  let seen;
  const t = await boot(async (o) => { seen = o; return 'Found 2 files.\nRESUMEN: Hay dos archivos.'; });
  const r = await t.call();
  assert.equal(r.status, 'done'); assert.equal(r.summary, 'Hay dos archivos.');
  assert.equal(seen.agent, 'bot-x'); assert.equal(seen.directory, 'D:/Bots/bot-x');
  assert.match(seen.text, /list my files/); assert.match(seen.text, /RESUMEN:/);
  const [item] = t.answers.list('S1'); assert.equal(item.by, 'Bot X'); assert.match(item.text, /Found 2 files/);
  t.close();
}

// 2. slower than Fish waits: reply "working" now, post to the chat when it finishes
{
  const t = await boot(() => new Promise((ok) => setTimeout(() => ok('Done late.\nRESUMEN: Listo.'), 120)), { replyMs: 30 });
  const r = await t.call();
  assert.equal(r.status, 'working'); assert.equal(t.answers.list('S1').length, 0);
  await new Promise((ok) => setTimeout(ok, 250));
  assert.match(t.answers.list('S1')[0].text, /Done late/);
  t.close();
}

// 3. permissions nobody can grant by voice are reported, not hidden
{
  const t = await boot(async (o) => { o.onDenied({ action: 'shell' }); return 'Could not run it.\nRESUMEN: No pude.'; });
  const r = await t.call();
  assert.equal(r.status, "done"); assert.match(r.summary, /no se aprobó a tiempo/); assert.ok(!/Hay|Found|Could not/.test(r.summary), "model claim is not spoken");
  assert.match(t.answers.list('S1')[0].text, /Not done.*shell/);
  t.close();
}

// 4. a session without a Rune bot still uses the plain model call
{
  const t = await boot(async () => { throw new Error('must not run'); });
  const r = await t.call('OTHER');
  assert.equal(r.status, 'done'); assert.equal(r.summary, 'plain');
  t.close();
}

// 5. a failing bot run is reported as failed
{
  const t = await boot(async () => { throw new Error('boom'); });
  assert.equal((await t.call()).status, 'failed');
  t.close();
}
console.log('OK botthink');

// 6. "ask" bots get the blocking rules; "full" bots get none
{
  let got;
  const answers = createAnswers(); answers.setBot('S3', 'bot-ask'); answers.setModel('S3', models[0]); answers.setBot('S4', 'bot-full'); answers.setModel('S4', models[0]);
  const botFor = (id) => ({ agent: id, directory: 'D:/Bots/x', name: id, permission: id === 'bot-ask' ? 'ask' : 'full' });
  const { handler } = createThink({ generate: async () => '', run: async (o) => { got = o; return 'x\nRESUMEN: y'; }, botFor, answers, token: TOKEN, models, defaultModel: models[0] });
  const srv = http.createServer(handler); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const hit = (sid) => fetch(`http://127.0.0.1:${srv.address().port}/fish/tools/think_with_opencode`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ question: 'q', fish_session_id: sid }) });
  await hit('S3'); assert.ok(got.permissions.filter((r) => ['edit', 'write'].includes(r.action)).every((r) => r.effect === 'deny'), 'write tools are denied for ask bots');
  assert.ok(got.permissions.filter((r) => ['shell', 'bash'].includes(r.action)).every((r) => r.effect === 'ask'), 'shell asks (and is then rejected)');
  await hit('S4'); assert.equal(got.permissions, undefined);
  srv.close();
}
console.log('OK botthink ask');

// 7. approvals: a pending request is visible, the user's decision resolves it, silence means reject
{
  const a = createAnswers();
  const p = a.requestApproval('S', { action: 'shell', resources: ['echo hi'], bot: 'B' }, 5000);
  const [q] = a.pendingApprovals('S');
  assert.equal(q.action, 'shell'); assert.deepEqual(q.resources, ['echo hi']); assert.equal(q.bot, 'B');
  assert.ok(a.decideApproval('S', q.id, 'once')); assert.equal(await p, 'once'); assert.equal(a.pendingApprovals('S').length, 0);
  assert.equal(await a.requestApproval('S', { action: 'shell' }, 20), 'reject', 'no answer in time rejects');
  assert.equal(a.decideApproval('S', 999, 'once'), false);
  const p2 = a.requestApproval('S', { action: 'shell' }, 5000); const [q2] = a.pendingApprovals('S');
  a.decideApproval('S', q2.id, 'always'); assert.equal(await p2, 'reject', 'only "once" ever allows');
}
console.log('OK approvals store');

// 8. the think tool asks the user through the approvals store and waits for the answer
{
  const answers = createAnswers(); answers.setBot('S9', 'bot-ask'); answers.setModel('S9', models[0]);
  const botFor = (id) => ({ agent: id, directory: 'D:/Bots/x', name: 'Ask Bot', permission: 'ask' });
  let decision;
  const run = async (o) => { decision = await o.onPermission({ action: 'shell', resources: ['ls'] }); if (decision === 'reject') o.onDenied({ action: 'shell' }); return 'Result.\nRESUMEN: Hecho.'; };
  const { handler } = createThink({ generate: async () => '', run, botFor, answers, token: TOKEN, models, defaultModel: models[0] });
  const srv = http.createServer(handler); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const hit = fetch(`http://127.0.0.1:${srv.address().port}/fish/tools/think_with_opencode`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify({ question: 'q', fish_session_id: 'S9' }) }).then((r) => r.json());
  await new Promise((ok) => setTimeout(ok, 50));
  const [q] = answers.pendingApprovals('S9'); assert.equal(q.bot, 'Ask Bot'); assert.deepEqual(q.resources, ['ls']);
  answers.decideApproval('S9', q.id, 'once');
  const r = await hit; assert.equal(decision, 'once'); assert.equal(r.status, 'done'); assert.equal(r.summary, 'Hecho.', 'approved run speaks its own summary');
  srv.close();
}
console.log('OK approvals via think');

// 9. a run with no text is a failure; one that fails late says so; a cancelled form sends the user to the chat; the card is whole
{
  const t = await boot(async () => '  ');
  assert.equal((await t.call()).status, 'failed', 'an empty answer is not "done"');
  t.close();
}
{
  const answers = createAnswers(); answers.setBot('L', 'b'); answers.setModel('L', models[0]);
  const botFor = () => ({ agent: 'b', directory: 'D:/x', name: 'B', permission: 'full' });
  let run = async () => { await new Promise((r) => setTimeout(r, 40)); throw new Error('late boom'); };
  const make = () => createThink({ generate: async () => '', run: (o) => run(o), botFor, answers, token: TOKEN, models, defaultModel: models[0], replyMs: 10 }).execute({ sid: 'L', question: 'q' });
  assert.equal((await make()).body.status, 'working');
  await new Promise((r) => setTimeout(r, 80));
  const [late] = answers.list('L');
  assert.ok(late?.late && late.failed && late.summary, 'the promised result says that it failed');

  run = async (o) => { o.onForm({ title: 'Trash 3 threads' }); return 'I could not.\nRESUMEN: Hecho.'; };
  const { body } = await make();
  assert.match(body.summary, /chat/);
  assert.match(answers.list('L').at(-1).text, /Trash 3 threads/);

  const command = 'echo ' + 'x'.repeat(900) + ' TAIL';
  run = async (o) => { o.onPermission({ action: 'bots_gmail_send', message: 'Sends mail', resources: ['1', '2', '3', '4', '5', command], metadata: { input: { to: 'a@example.com', body: command } } }); return 'x'; };
  await make();
  const [q] = answers.pendingApprovals('L');
  assert.equal(q.message, 'Sends mail');
  assert.deepEqual(q.input, ['to: a@example.com', 'body: ' + command]);
  assert.equal(q.resources.at(-1), command);
  answers.decideApproval('L', q.id, 'reject');
}
console.log('OK failures, forms and whole cards');
