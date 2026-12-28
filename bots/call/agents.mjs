// node agents.mjs            -> lists your agents (name + id)
// node agents.mjs use Nyx    -> writes FISH_AGENT_ID for that agent into the data folder's .env
// node agents.mjs publish Nyx -> publishes the draft (needed before real sessions)
// Under Rune the data folder is %APPDATA%\rune-opencode\plugin-data\bots (Windows) or
// ${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots (Linux). Point this command at it with:
//   Windows PowerShell: $env:RUNE_CALL_DATA_DIR = "$env:APPDATA\rune-opencode\plugin-data\bots"; node bots/call/agents.mjs use Nyx
//   Linux: RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/agents.mjs use Nyx
// Without RUNE_CALL_DATA_DIR it reads bots/call/.env (standalone server without a data folder).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConfig } from './lib/config.mjs';
const dir = path.dirname(fileURLToPath(import.meta.url));
const dataDir = process.env.RUNE_CALL_DATA_DIR || dir;
const cfg = loadConfig(dataDir, dir);
if (!cfg.key) { console.error('Falta FISH_API_KEY en el .env de la carpeta de datos (define RUNE_CALL_DATA_DIR para usar la de Rune)'); process.exit(1); }
const H = { authorization: `Bearer ${cfg.key}` };
const r = await fetch(cfg.api + '/v1/agent/agents', { headers: H });
if (!r.ok) { console.error('Fish respondió', r.status, r.status === 401 ? '(key incorrecta o caducada)' : ''); process.exit(1); }
const j = await r.json();
const list = j.items || j.agents || j.data || (Array.isArray(j) ? j : []);
const name = (a) => a.name || a.agent_name || '(sin nombre)', id = (a) => a.agent_id || a.id;
const [cmd, want] = process.argv.slice(2);
if (!cmd) { if (!list.length) console.log('No hay agentes en este workspace. Respuesta:', JSON.stringify(j).slice(0, 300)); for (const a of list) console.log(`${name(a)}  ${id(a)}`); process.exit(0); }
const a = list.find((x) => name(x).toLowerCase() === String(want).toLowerCase());
if (!a) { console.error('No encuentro ese agente. Usa: node agents.mjs'); process.exit(1); }
if (cmd === 'use') {
  const f = path.join(dataDir, '.env'); let t = existsSync(f) ? readFileSync(f, 'utf8') : '';
  t = /^FISH_AGENT_ID=.*$/m.test(t) ? t.replace(/^FISH_AGENT_ID=.*$/m, `FISH_AGENT_ID=${id(a)}`) : t + `\nFISH_AGENT_ID=${id(a)}\n`;
  writeFileSync(f, t); console.log(`FISH_AGENT_ID guardado para ${name(a)}`);
} else if (cmd === 'publish') {
  const p = await fetch(`${cfg.api}/v1/agent/agents/${id(a)}/publish`, { method: 'POST', headers: H });
  console.log('publish:', p.status, p.ok ? 'OK' : JSON.stringify(await p.json().catch(() => ({}))));
} else if (cmd === 'clone') { // clone <name> <newName>: copies prompt+voice into a new agent and adds it to bots.json as a custom-LLM bot
  const newName = process.argv[4]; if (!newName) { console.error('Falta el nombre nuevo'); process.exit(1); }
  const c = await (await fetch(`${cfg.api}/v1/agent/agents/${id(a)}/config`, { headers: H })).json();
  const body = { name: newName, config: { prompt: c.prompt, voice: c.voice } };
  const p = await fetch(cfg.api + '/v1/agent/agents', { method: 'POST', headers: { ...H, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await p.json().catch(() => ({}));
  if (!p.ok) { console.error('clone falló', p.status, JSON.stringify(j).slice(0, 600)); process.exit(1); }
  const f = path.join(dir, 'bots.json'); const bots = JSON.parse(readFileSync(f, 'utf8'));
  const slug = newName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'bot';
  let botId = slug; for (let n = 2; bots.some((b) => b.id === botId); n++) botId = slug + '-' + n;
  bots.push({ id: botId, name: newName, emoji: '🧠', agentId: j.agent_id, customLlm: true }); writeFileSync(f, JSON.stringify(bots, null, 2));
  console.log('creado', newName, j.agent_id);
} else if (cmd === 'llm') { // llm <name> <https://public-host>: points the agent at our /v1/chat/completions, tests it and publishes
  const base = process.argv[4]; const token = process.env.BRIDGE_TOOL_TOKEN;
  if (!/^https:\/\//.test(base || '') || !token) { console.error('Uso: node agents.mjs llm <nombre> https://host-del-tunel   (y BRIDGE_TOOL_TOKEN en el .env de la carpeta de datos; RUNE_CALL_DATA_DIR para la de Rune)'); process.exit(1); }
  const jh = { ...H, 'content-type': 'application/json' };
  const pa = await fetch(`${cfg.api}/v1/agent/agents/${id(a)}/config`, { method: 'PATCH', headers: jh, body: JSON.stringify({ llm: { custom: { base_url: base.replace(/\/+$/, '') + '/v1', model: 'opencode/default', api_key: token } } }) });
  console.log('patch:', pa.status, pa.ok ? 'OK' : JSON.stringify(await pa.json().catch(() => ({}))).slice(0, 400)); if (!pa.ok) process.exit(1);
  const t = await (await fetch(`${cfg.api}/v1/agent/agents/${id(a)}/llm/custom/test`, { method: 'POST', headers: H })).json().catch(() => ({}));
  console.log('test:', JSON.stringify(t).slice(0, 600));
  if (t.error || !t.streams_content || (t.status_code && t.status_code >= 300)) { console.error('El test falló; no publico.'); process.exit(1); }
  const pu = await fetch(`${cfg.api}/v1/agent/agents/${id(a)}/publish`, { method: 'POST', headers: H }); console.log('publish:', pu.status);
} else if (cmd === 'think') { // think <name> <https://host>: registers the think_with_opencode webhook tool, attaches it, adds the prompt rule, publishes
  const base = process.argv[4]; const token = process.env.BRIDGE_TOOL_TOKEN;
  if (!/^https:\/\//.test(base || '') || !token) { console.error('Uso: node agents.mjs think <nombre> https://host-del-tunel   (y BRIDGE_TOOL_TOKEN en el .env de la carpeta de datos; RUNE_CALL_DATA_DIR para la de Rune)'); process.exit(1); }
  const jh = { ...H, 'content-type': 'application/json' }; const aid = id(a);
  const tool = {
    tool_type: 'webhook', name: 'think_with_opencode',
    description: 'Consulta a un modelo más potente para preguntas que requieren razonar, planificar, programar o explicar con detalle. La respuesta completa se muestra en el chat del usuario; esta herramienta devuelve un resumen corto para decirlo en voz alta.',
    parameters: { type: 'object', properties: { question: { type: 'string', description: 'La pregunta del usuario, completa y autocontenida.', minLength: 1 }, context: { type: 'string', description: 'Contexto breve de la conversación, si ayuda.' } }, required: ['question'], additionalProperties: false },
    method: 'POST', url: base.replace(/\/+$/, '') + '/fish/tools/think_with_opencode', content_type: 'application/json',
    body_template: '{ "question": "{{question}}", "context": "{{context}}", "fish_session_id": "{{system.session_id}}" }',
    headers: [{ name: 'Authorization', value: `Bearer ${token}`, kind: 'authorization_bearer' }],
    execution_mode: 'background', timeout_seconds: 290, error_handling: 'passthrough',
  };
  const lt = await (await fetch(cfg.api + '/v1/agent/tools', { headers: H })).json().catch(() => ({}));
  const tools = lt.items || lt.tools || lt.data || (Array.isArray(lt) ? lt : []);
  const ex = tools.find((t) => t.name === tool.name);
  const tr = ex ? await fetch(`${cfg.api}/v1/agent/tools/${ex.tool_id || ex.id}`, { method: 'PATCH', headers: jh, body: JSON.stringify(Object.fromEntries(Object.entries(tool).filter(([k]) => k !== 'tool_type'))) })
                : await fetch(cfg.api + '/v1/agent/tools', { method: 'POST', headers: jh, body: JSON.stringify(tool) });
  const tj = await tr.json().catch(() => ({}));
  if (!tr.ok) { console.error('tool falló', tr.status, JSON.stringify(tj).slice(0, 500)); process.exit(1); }
  const toolId = tj.tool_id || tj.id || ex?.tool_id || ex?.id; console.log(ex ? 'herramienta actualizada' : 'herramienta creada', toolId);
  const conf = await (await fetch(`${cfg.api}/v1/agent/agents/${aid}/config`, { headers: H })).json();
  const ids = [...new Set([...(conf.tools?.tool_ids || []), toolId])];
  const MARK = '[[opencode-think]]';
  const rule = `${MARK}\nPara preguntas que requieran razonar, planificar, programar o explicar con detalle, usa la herramienta think_with_opencode con la pregunta del usuario.\nAntes de llamarla, di en voz alta UNA frase breve y natural que reconozca lo que te piden, como lo diría una persona de verdad: que refleje el tema concreto de la pregunta y el tono de la conversación. Improvisa cada vez con palabras distintas; nunca uses una fórmula fija ni repitas la misma frase en la llamada. Después llama a la herramienta en ese mismo turno.\nCuando llegue el resultado, di solo el resumen en una o dos frases cortas, con tus propias palabras, y menciona de forma natural que el detalle está en el chat.\nPara charla normal y preguntas simples responde tú directamente, sin herramienta y sin esa frase previa.`;
  const sp = String(conf.prompt?.system_prompt || ''); const i = sp.indexOf(MARK);
  const system_prompt = (i >= 0 ? sp.slice(0, i).trimEnd() : sp.trimEnd()) + '\n\n' + rule;
  const pa = await fetch(`${cfg.api}/v1/agent/agents/${aid}/config`, { method: 'PATCH', headers: jh, body: JSON.stringify({ tools: { ...conf.tools, enabled: true, tool_ids: ids }, prompt: { ...conf.prompt, system_prompt } }) });
  console.log('config:', pa.status, pa.ok ? 'OK' : JSON.stringify(await pa.json().catch(() => ({}))).slice(0, 500)); if (!pa.ok) process.exit(1);
  const pu = await fetch(`${cfg.api}/v1/agent/agents/${aid}/publish`, { method: 'POST', headers: H }); console.log('publish:', pu.status);
} else console.error('Comandos: (vacío) | use <nombre> | publish <nombre> | clone <nombre> <nuevo> | llm <nombre> <https-url> | think <nombre> <https-url>');
