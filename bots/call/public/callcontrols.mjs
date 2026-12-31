// Small pieces of the call page kept apart from the DOM wiring in app.mjs, so they can be tested in Node.

/** A two-state button: what it shows is always what it does. */
export function setPressed(button, on, [whenOff, whenOn]) {
  button.setAttribute('aria-pressed', String(on));
  button.setAttribute('aria-label', on ? whenOn : whenOff);
}
export const MIC_LABELS = ['Mute microphone', 'Unmute microphone'];
export const SPEAKER_LABELS = ['Mute speaker', 'Unmute speaker'];

/** Each call opens with the microphone on, so a "muted" left from the call before would be a lie. */
export function resetMic(button) { setPressed(button, false, MIC_LABELS); }

/** The agent's audio elements are new in each call: they follow the speaker button. */
export function applySpeaker(button, audios) {
  const off = button.getAttribute('aria-pressed') === 'true';
  for (const audio of audios) audio.muted = off;
}

const KEY_NAMES = { FISH: 'Fish Audio', OPENAI: 'OpenAI', XAI: 'Grok', ELEVENLABS: 'ElevenLabs' };
/** A start error in words: the server's own reason without its JSON, and where to add a missing key. */
export function errorText(value) {
  const raw = String(value?.message || value || 'unknown error').replace(/\s+/g, ' ').trim();
  const [, json] = /^session \d+: (\{.*\})$/.exec(raw) || [];
  let text = raw;
  try { const { error } = JSON.parse(json); if (typeof error === 'string' && error) text = error; } catch { /* not JSON: as it came */ }
  const [, key] = /^(\w+?)_API_KEY is not set$/.exec(text) || [];
  return key ? `there is no ${KEY_NAMES[key] || key} key. Add it in OpenCode: Settings › Bots.` : text;
}

/** What an approval card shows, whole: the card scrolls, it never cuts. */
export function approvalText({ action, message, input, resources } = {}) {
  const list = (v) => (Array.isArray(v) ? v : []);
  return [action, message, ...list(input), ...list(resources)].filter(Boolean).join('\n');
}
