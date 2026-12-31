import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildPersona, cleanInstructions, sharedPart, loadBotMemory } from '../lib/persona.mjs';

const AGENT = 'Eres Nyx, un asistente de voz personal.\nSé breve.\n\n[[opencode-think]]\nUsa think_with_opencode.';

test('sharedPart drops only the identity line and keeps the think rule', () => {
  const s = sharedPart(AGENT);
  assert.ok(!/Eres Nyx/.test(s));
  assert.ok(s.includes('[[opencode-think]]') && s.includes('think_with_opencode'));
});

test('buildPersona names the bot, pins the language and keeps instructions', () => {
  const p = buildPersona({ name: 'Bonni-E', description: 'Pspspsps' }, 'en', 'Habla como una coneja.', AGENT);
  assert.match(p.system_prompt, /You are Bonni-E, «Pspspsps»/);
  assert.match(p.system_prompt, /Speak English by default/);
  assert.match(p.system_prompt, /strictly in English/i);
  assert.match(p.system_prompt, /question.*context.*English.*think_with_opencode/);
  assert.match(p.system_prompt, /Current date: \d{4}-\d{2}-\d{2}\./);
  assert.match(p.system_prompt, /Habla como una coneja\./);
  assert.match(p.system_prompt, /think_with_opencode/);
  assert.ok(!/Eres Nyx/.test(p.system_prompt));
  assert.match(p.first_message, /Bonni-E/);
});

test('unknown language falls back to Spanish; empty instructions add no block', () => {
  const p = buildPersona({ name: 'X' }, 'zz', '', '');
  assert.match(p.system_prompt, /español/);
  assert.match(p.system_prompt, /Fecha actual: \d{4}-\d{2}-\d{2}\./);
  assert.match(p.system_prompt, /question.*context.*español.*think_with_opencode/);
  assert.ok(!/Instrucciones de/.test(p.system_prompt));
});

test('buildPersona injects custom date, memory, and recentChat (es and en) with cap', () => {
  const es = buildPersona(
    { name: 'Nyx' },
    'es',
    '',
    '',
    {
      date: '2026-12-06',
      memory: '- Prefiere respuestas cortas',
      recentChat: [
        { role: 'user', text: 'Hola Nyx' },
        { role: 'assistant', text: 'Hola, ¿cómo vas?' },
      ],
    },
  );
  assert.ok(es.system_prompt.includes('Fecha actual: 2026-12-06.'));
  assert.ok(es.system_prompt.includes('Memoria permanente sobre el usuario:\n- Prefiere respuestas cortas'));
  assert.ok(es.system_prompt.includes('Resumen de los últimos mensajes del chat:\nUsuario: Hola Nyx\nNyx: Hola, ¿cómo vas?'));

  const longChat = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 === 0 ? 'user' : 'assistant', text: `msg-${i} ` + 'x'.repeat(250) }));
  const en = buildPersona(
    { name: 'Nyx' },
    'en',
    '',
    '',
    {
      date: '2026-12-06',
      memory: '- Name is Alex',
      recentChat: longChat,
    },
  );
  assert.ok(en.system_prompt.includes('Current date: 2026-12-06.'));
  assert.ok(en.system_prompt.includes('Permanent memory about the user:\n- Name is Alex'));
  const chatStart = en.system_prompt.indexOf('Recent chat messages:\n');
  assert.ok(chatStart >= 0);
  const chatEnd = en.system_prompt.indexOf('\n\nAnswer in one or two', chatStart);
  const chatBody = en.system_prompt.slice(chatStart + 'Recent chat messages:\n'.length, chatEnd);
  assert.ok(chatBody.includes('User: msg-0'));
  assert.ok(chatBody.includes('Nyx: msg-1'));
  assert.ok(chatBody.length <= 1605, `expected capped chat block, got ${chatBody.length}`);
});

test('loadBotMemory extracts In every chat bullets, strips (none), caps at 800, and handles missing/bad ids', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rune-mem-test-'));
  try {
    mkdirSync(path.join(dir, 'bot-a'), { recursive: true });
    writeFileSync(path.join(dir, 'bot-a', 'MEMORY.md'), [
      '# Memory',
      '',
      '## In every chat',
      '- User likes concise answers',
      '- (none)',
      '',
      '- Timezone is UTC-5',
      '',
      '## Other section',
      '- Should not be included',
    ].join('\n'), 'utf8');

    const mem = loadBotMemory('bot-a', dir);
    assert.equal(mem, '- User likes concise answers\n- Timezone is UTC-5');

    mkdirSync(path.join(dir, 'bot-empty'), { recursive: true });
    writeFileSync(path.join(dir, 'bot-empty', 'MEMORY.md'), '## In every chat\n- (none)\n(none)\n', 'utf8');
    assert.equal(loadBotMemory('bot-empty', dir), '');

    mkdirSync(path.join(dir, 'bot-long'), { recursive: true });
    writeFileSync(path.join(dir, 'bot-long', 'MEMORY.md'), '## In every chat\n- ' + 'z'.repeat(1200) + '\n', 'utf8');
    assert.equal(loadBotMemory('bot-long', dir).length, 800);

    assert.equal(loadBotMemory('missing-bot', dir), '');
    assert.equal(loadBotMemory('../escape', dir), '');
    assert.equal(loadBotMemory('', dir), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cleanInstructions strips control characters, trims and caps', () => {
  assert.equal(cleanInstructions('  hola\u0000 mundo \n'), 'hola mundo');
  assert.equal(cleanInstructions(42), '');
  assert.equal(cleanInstructions('a'.repeat(5000)).length, 2000);
});

// Everything the voice model writes is spoken: the last rule forbids narrating its reasoning (Gemma did, 2026-12-11).
{
  const { buildPersona: bp } = await import('../lib/persona.mjs');
  const es = bp({ name: 'Nyx' }, 'es', '', '').system_prompt;
  assert.match(es.split('\n\n').at(-1), /se lee en voz alta/);
  const en = bp({ name: 'Nyx' }, 'en', '', '').system_prompt;
  assert.match(en.split('\n\n').at(-1), /read aloud/);
}
