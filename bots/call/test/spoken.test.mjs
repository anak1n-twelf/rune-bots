// node --test bots/call/test/spoken.test.mjs
// What the voice is told: one language per call, one short announcement, and what to do with a word heard wrong.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPersona } from '../lib/persona.mjs';
import { buildBotPrompt, buildDeepPrompt, createAnswers, createThink } from '../lib/think.mjs';
import { THINK_TOOL } from '../lib/openai.mjs';

const SPANISH = /\b(eres|usuario|chat del|petición|estoy|dile|di solo|pude|instrucciones)\b/i;

test('an English call has no Spanish in its prompt; a Spanish one is as it was', () => {
  const en = buildPersona({ name: 'Nova', description: 'Helps' }, 'en', 'Be kind.', '').system_prompt;
  assert.doesNotMatch(en, SPANISH);
  assert.match(en, /You are Nova/);
  assert.match(buildPersona({ name: 'Nova' }, 'es', '', '').system_prompt, /^Eres Nova/);
});

test('the voice may announce a lookup, asks about what it did not catch, and confirms before acting', () => {
  for (const [lang, rules] of [['en', [/one short sentence with what you will check/, /ask only about that part/, /wait for a yes/]], ['es', [/una frase corta con lo que vas a mirar/, /pregunta solo por esa parte/, /espera un sí/]]]) {
    const text = buildPersona({ name: 'X' }, lang, '', '').system_prompt;
    for (const rule of rules) assert.match(text, rule);
  }
  assert.doesNotMatch(buildPersona({ name: 'X' }, 'en', '', '').system_prompt, /never explain what the user is asking, what you will do/);
});

test('the bot knows the request was heard, not typed', () => {
  assert.match(buildBotPrompt('q', '', true, 'en'), /transcribed from speech[\s\S]*do not do it: ask in RESUMEN/);
  assert.match(buildDeepPrompt('q', 'c', 'en'), /Answer in English/);
  assert.match(buildDeepPrompt('q', 'c'), /Responde en español/);
  assert.ok(THINK_TOOL.parameters.properties.question.description && THINK_TOOL.parameters.properties.context.description);
});

test('what the tool gives the voice is in the language of the call', async () => {
  for (const [lang, want] of [['en', /still on your last request/], ['es', /Sigo con tu petición/]]) {
    const answers = createAnswers();
    answers.setLang('s', lang);
    let end;
    const run = () => new Promise((done) => { end = () => done('Full.\nRESUMEN: Done.'); });
    const think = createThink({ run, botFor: () => ({ agent: 'a', name: 'A' }), answers, token: 'x', models: ['m'], defaultModel: 'm', replyMs: 5000 });
    const first = think.execute({ sid: 's', question: 'one' });
    await new Promise((done) => setTimeout(done, 5));
    const second = (await think.execute({ sid: 's', question: 'two' })).body;
    assert.equal(second.status, 'working');
    assert.match(second.summary, want);
    end();
    const body = (await first).body;
    assert.equal(body.status, 'done');
    if (lang === 'en') assert.doesNotMatch(second.note + body.note, SPANISH);
  }
});
