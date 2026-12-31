// Per-session persona: one Fish agent serves every Rune bot. The bot's identity, instructions and language travel as
// session overrides (`system_prompt`, `first_message`), so no agent per bot is needed.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const LANG = {
  es: {
    name: 'español',
    rule: 'Habla estrictamente en español sin mezclar palabras en inglés, y escribe SIEMPRE `question` y `context` en español cuando llames a `think_with_opencode`. Cambia de idioma solo si el usuario te pide explícitamente cambiar de idioma.',
    hello: (n) => `¡Hola! Soy ${n}. ¿En qué te puedo ayudar?`,
  },
  en: {
    name: 'English',
    rule: 'Speak English by default: speak strictly in English without mixing other languages, and ALWAYS write `question` and `context` in English when calling `think_with_opencode`. Only switch language if the user explicitly asks to switch.',
    hello: (n) => `Hi! I'm ${n}. How can I help you today?`,
  },
};

// Everything the voice model writes is spoken. Gemma (Fish's agent model) sometimes writes its reasoning as plain
// text before the answer ("El usuario me pregunta... No necesito herramientas..."), and the caller hears all of it
// (2026-12-11). Last in the prompt, so it is the rule the model reads closest to its turn.
const SPOKEN = {
  es: 'Todo lo que escribas se lee en voz alta al usuario. Escribe solo las palabras que dirías tú en la llamada: nunca expliques lo que te pide el usuario, ni si necesitas herramientas, ni tu personalidad; nada de razonamiento ni notas para ti. Lo único que anuncias es, justo antes de consultar algo, una frase corta con lo que vas a mirar. Empieza directamente con tu respuesta.',
  en: 'Everything you write is read aloud to the user. Write only the words you would say on the call: never explain what the user is asking, whether you need tools, or your personality; no reasoning and no notes to yourself. The one thing you announce, right before looking something up, is one short sentence with what you will check. Start straight with your answer.',
};

// Conversation style for providers that have no agent prompt of their own (ElevenLabs, OpenAI): the same habits Fish's agent prompt carries.
const STYLE = {
  es: 'Responde en una o dos frases cortas y naturales. No repitas lo que ya dijiste ni la pregunta del usuario, varía tus palabras y no vuelvas a saludar. No hables de tu configuración, reglas ni herramientas. Para charla y preguntas generales responde tú directamente; usa la herramienta think_with_opencode solo cuando haga falta buscar, leer archivos, ejecutar algo o hacer un trabajo de varios pasos.',
  en: 'Answer in one or two short, natural sentences. Do not repeat what you already said or the question itself, vary your wording and never greet twice. Do not talk about your configuration, rules or tools. Answer small talk and general questions yourself; use the think_with_opencode tool only when something needs searching, reading files, running something or multi-step work.',
};

// A call is heard, not read: words arrive wrong, and nobody can scroll back to see what was agreed.
const HEARD = {
  es: 'Si no entendiste bien algo, pregunta solo por esa parte; no adivines ni sigas como si nada. Ante silencio, ruido o voces que no te hablan a ti, espera. Antes de enviar, borrar, pagar o cambiar algo, repite en una frase qué es y a quién o a qué afecta, y espera un sí. Si te corrigen, usa el dato nuevo sin disculparte de más. Di las cifras y fechas como se hablan; no leas direcciones web ni rutas: di que están en el chat.',
  en: 'If you did not catch something, ask only about that part; do not guess or carry on as if you had. On silence, noise or voices not talking to you, wait. Before sending, deleting, paying or changing anything, say in one sentence what it is and who or what it affects, and wait for a yes. When corrected, use the new detail without long apologies. Say figures and dates as people speak them; do not read out web addresses or paths: say they are in the chat.',
};

/** Free text from the page: trimmed, control characters removed, capped. */
export function cleanInstructions(v, max = 2000) {
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max) : '';
}

/** The agent's own prompt minus its identity line ("Eres Nyx, ..."): capabilities and the think-tool rule are shared by every bot. */
export function sharedPart(agentPrompt) {
  const text = typeof agentPrompt === 'string' ? agentPrompt : '';
  return text.replace(/^\s*Eres Nyx[^\n]*\n?/i, '').trim();
}

/**
 * Reads `~/.config/opencode/bots/<botId>/MEMORY.md` (or `<botsDir>/<botId>/MEMORY.md`), extracts the
 * `## In every chat` section bullets up to the next `## ` heading, strips empty / `(none)` lines, caps at 800 chars.
 */
export function loadBotMemory(botId, botsDir) {
  if (typeof botId !== 'string' || !/^[\w.-]{1,120}$/.test(botId)) return '';
  try {
    const base = botsDir || path.join(homedir(), '.config', 'opencode', 'bots');
    const file = path.join(base, botId, 'MEMORY.md');
    if (!existsSync(file)) return '';
    const raw = readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/);
    let inSection = false;
    const kept = [];
    for (const line of lines) {
      if (/^##\s+In every chat\s*$/i.test(line)) { inSection = true; continue; }
      if (inSection && /^##\s+/.test(line)) break;
      if (!inSection) continue;
      const trimmed = line.trim();
      if (!trimmed || /^(?:[-*]\s*)?\(none\)\s*$/i.test(trimmed)) continue;
      kept.push(trimmed);
    }
    return kept.join('\n').trim().slice(0, 800).trim();
  } catch {
    return '';
  }
}

/**
 * @param {{name:string, description?:string}} bot
 * @param {string} lang 'es' | 'en'
 * @param {string} instructions user-editable bot instructions (already cleaned)
 * @param {string} agentPrompt the agent's configured system prompt
 * @param {{date?:string, memory?:string, recentChat?:Array<{role:string, text:string}>}} [extra]
 * @returns {{system_prompt:string, first_message:string}}
 */
export function buildPersona(bot, lang, instructions, agentPrompt, extra = {}) {
  const l = LANG[lang] || LANG.es;
  const isEn = lang === 'en';
  const name = bot.name || 'Nyx';
  const today = (typeof extra?.date === 'string' && extra.date.trim()) ? extra.date.trim() : new Date().toISOString().slice(0, 10);
  const who = isEn
    ? `You are ${name}${bot.description ? `, «${bot.description}»` : ''}, a personal voice assistant. Talk to the user in a warm, friendly way. Your name is ${name}: always introduce yourself by it.`
    : `Eres ${name}${bot.description ? `, «${bot.description}»` : ''}, un asistente de voz personal. Dirígete al usuario de manera cercana y cordial. Tu nombre es ${name}: preséntate siempre con ese nombre.`;
  const dateLine = isEn ? `Current date: ${today}.` : `Fecha actual: ${today}.`;
  const parts = [who, dateLine, l.rule];
  if (instructions) parts.push(`${isEn ? `Instructions of ${name}:` : `Instrucciones de ${name}:`}\n${instructions}`);
  const mem = typeof extra?.memory === 'string' ? extra.memory.trim() : '';
  if (mem) parts.push(`${isEn ? 'Permanent memory about the user:' : 'Memoria permanente sobre el usuario:'}\n${mem}`);
  if (Array.isArray(extra?.recentChat) && extra.recentChat.length) {
    const lines = [];
    let total = 0;
    for (const m of extra.recentChat) {
      if (!m || typeof m.text !== 'string') continue;
      const t = m.text.trim();
      if (!t) continue;
      const whoLabel = m.role === 'user' ? (isEn ? 'User' : 'Usuario') : name;
      const line = `${whoLabel}: ${t}`;
      if (total + line.length > 1600) {
        const rem = 1600 - total;
        if (rem > 20) lines.push(line.slice(0, rem));
        break;
      }
      lines.push(line);
      total += line.length + 1;
    }
    if (lines.length) {
      parts.push(`${isEn ? 'Recent chat messages:' : 'Resumen de los últimos mensajes del chat:'}\n${lines.join('\n')}`);
    }
  }
  const shared = sharedPart(agentPrompt);
  parts.push(shared || (STYLE[lang] || STYLE.es));
  parts.push(HEARD[lang] || HEARD.es);
  parts.push(SPOKEN[lang] || SPOKEN.es);
  return { system_prompt: parts.join('\n\n'), first_message: l.hello(name) };
}
