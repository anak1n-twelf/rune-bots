// The end-of-call card instructions, written next to the call's transcript (calls/<stamp>.card.md) so the prompt the
// plugin posts in the chat stays one line: the chat shows the prompt's text as is (it ignores `displayText` and shows
// HTML comments in user bubbles), so anything put in the prompt is on screen. The plugin names the section to follow:
// "BetterUI" when that plugin is on, "Rune UI" otherwise. Both templates are the syntax itself, so the summary turn
// never goes looking for a skill (a bot once hunted a missing `rune-ui` skill across the disk and hung the run).

/** "14s", "1m 04s": the same format the plugin shows. */
export function formatDuration(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return mins > 0 ? `${mins}m ${String(secs).padStart(2, '0')}s` : `${secs}s`;
}

const clean = (s) => String(s || '').replace(/["\r\n]/g, ' ').trim();

/** Markdown with a "BetterUI" and a "Rune UI" section; `dur` and `provider` are filled in. */
export function cardInstructions({ durationSec, provider }) {
  const dur = formatDuration(durationSec);
  const prov = clean(provider) || 'voice';
  return [
    '# End-of-call card',
    '',
    'Write the reply directly with the template of your section: do NOT load skills, do NOT use more tools or look the syntax up; you already have it here. Fill in only the texts <in angle brackets>. Write everything people read, labels included, in the language of the call. After it, the verbatim transcript from the call file in a Markdown quote block. Nothing else.',
    '',
    '## BetterUI',
    '',
    'Start the reply with exactly this hidden comment (the chat does not show it; it is drawn as a card). One Event per point agreed or done (tone "success") or pending (tone "warning"); 2 or 3 short suggestions to carry on; never use double quotes inside a text; every line is `name = ...`; no Markdown inside the comment. Do not repeat the summary in prose: the card already shows it.',
    '',
    '<!--betterui',
    `root = Card("Voice call", "${dur} · ${prov}", "chat", [points, facts, next])`,
    'points = Timeline([Event("<point agreed or done>", "", "<short detail>", "success"), Event("<pending, if any>", "", "", "warning")])',
    `facts = KeyValue([["Duration", "${dur}"], ["Provider", "${prov}"], ["Topic", "<topic in 2-4 words>"]])`,
    'next = Suggestions(["<useful next question>", "<another>"])',
    '-->',
    '',
    '## Rune UI',
    '',
    'Start the reply with exactly one ```ui block (a native outline). One item per point agreed or pending; at most 30 lines; children indented with 2 spaces; do not invent colours or sizes, the tone goes only in braces {done|proposal|risk|working}. After it, a prose summary of 2-3 points.',
    '',
    '```ui',
    'box Voice call',
    '  item {done} <point agreed or done>',
    '  item {proposal} <pending, if any>',
    `  kv Duration: ${dur}`,
    `  kv Provider: ${prov}`,
    '  chips voice, summary',
    '```',
    '',
  ].join('\n');
}
