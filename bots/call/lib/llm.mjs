// OpenAI-compatible /v1/chat/completions for Fish "custom LLM", answered by an OpenCode model.
import { timingSafeEqual, createHash } from 'node:crypto';
const sha = (s) => createHash('sha256').update(String(s)).digest();
export function buildPrompt(messages = [], maxChars = 24000) {
  const sys = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const turns = messages.filter((m) => m.role === 'user' || (m.role === 'assistant' && m.content)).map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content}`);
  let body = turns.join('\n');
  if (sys.length + body.length > maxChars) body = body.slice(-Math.max(2000, maxChars - sys.length));
  return `[Instrucciones del agente]\n${sys}\n\n[Conversación]\n${body}\n\nResponde ahora como el Asistente con el siguiente turno hablado, breve y natural. Solo el texto.`;
}
const pieces = (t) => t.match(/[^.!?\n]+[.!?]*\s*/g) || [t];
export const FALLBACK = 'Perdona, el modelo tardó demasiado. ¿Puedes repetirlo?';
export function createLlm({ generate, token, models, defaultModel, timeoutMs = 28000 }) {
  const authed = (req) => { const m = /^Bearer (.+)$/.exec(req.headers.authorization || ''); return !!m && timingSafeEqual(sha(m[1]), sha(token)); };
  async function handler(req, res) {
    try { await handle(req, res); } catch (e) { console.error('llm handler:', e?.code || e?.message); try { res.destroy(); } catch {} }
  }
  async function handle(req, res) {
    if (req.method !== 'POST' || !/^\/v1\/chat\/completions\/?$/.test(req.url)) { res.writeHead(404); return res.end(); }
    if (!authed(req)) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"unauthorized"}'); }
    const chunks = []; let bytes = 0; // joined as bytes: a character can be split between two chunks
    for await (const c of req) { const part = Buffer.from(c); chunks.push(part); bytes += part.length; if (bytes > 5e5) { res.writeHead(413); return res.end(); } }
    const raw = Buffer.concat(chunks).toString('utf8');
    let b; try { b = JSON.parse(raw); } catch { res.writeHead(400); return res.end(); }
    const asked = b.fishaudio_extra_body?.model;
    const model = models.includes(asked) ? asked : defaultModel;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' });
    const id = 'chatcmpl-' + Date.now(), created = (Date.now() / 1000) | 0;
    const chunk = (o) => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, ...o })}\n\n`);
    const send = (delta, finish = null) => chunk({ choices: [{ index: 0, delta, finish_reason: finish }] });
    send({ role: 'assistant', content: '' });
    const ac = new AbortController(); const t0 = Date.now(); const timer = setTimeout(() => ac.abort(), timeoutMs);
    res.on('close', () => { if (!res.writableEnded) ac.abort(); });
    let text;
    try { text = String((await generate(model, buildPrompt(b.messages), ac.signal)) ?? '').replace(/\s+/g, ' ').trim() || FALLBACK; }
    catch (e) { console.error('llm generate:', e?.name, String(e?.message || e).slice(0, 200)); text = FALLBACK; } finally { clearTimeout(timer); }
    for (const p of pieces(text)) send({ content: p });
    send({}, 'stop');
    if (b.stream_options?.include_usage) chunk({ choices: [], usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
    res.end('data: [DONE]\n\n');
    console.log(`llm ${model} ${Date.now() - t0}ms ${text.length}ch`);
  }
  return { handler };
}
