// The lesson on building dashboards. dashboard.js writes it to the user's skills while there are bots; Fridge, which has no
// skill, gives it from its read tool. The
// formats come from dashboard-model.js, so they are always the ones the tool checks.
const M = require("./dashboard-model");

const USE = {
  number: "one figure that matters, with its change and trend",
  stats: "two to six figures that are read together",
  chart: "column or line: change over time; bar: compare names; area: volume over time; donut: parts of a whole, at most 6",
  table: "exact values with several fields each",
  ranking: "the best or the most, in order",
  funnel: "how many are left after each step",
  heatmap: "activity by day, or when in the week something happens",
  gauge: "one level against its limits: disk, budget, quota",
  progress: "how far several goals are",
  status: "what works and what does not: services, builds, accounts",
  timeline: "a plan, a roadmap or what happened, in order",
  calendar: "things with a date, over a month",
  countdown: "time left until one moment",
  board: "work by stage",
  todo: "things the user will tick off",
  list: "short points or news the user only reads",
  text: "an explanation or summary in Markdown",
  callout: "the one thing to know today: a warning, an insight, a quote",
  image: "a picture or a screenshot from this computer",
  links: "places the user goes to often",
  buttons: "requests the user repeats to you",
  app: "anything else: a tool, a game, a simulator, a map, a live clock, a chart of a kind not listed. You program it (see Free cards)",
  betterui: "anything interactive or special the others cannot show. Load the betterui skill for its syntax",
};

/** What changes with the plugin that gives the lesson. */
const WORDS = {
  read: "bots_dashboard_read", write: "bots_dashboard_write", skill: "bots-dashboard",
  learn: "For a new dashboard load the bots-dashboard skill first.", all: "The bots-dashboard skill has them all.", where: "the bots-dashboard skill",
  reads: "Read your page in the user's Fridge (their dashboard): its tabs", writes: "Put cards on your page in the user's Fridge (their dashboard)", named: "Tab name, made if new. Empty: the first page.",
  general: "true: in General, the Fridge of no bot; only when asked. false: back in yours.",
  title: "Dashboard", dashboard: "dashboard", tab: "tab",
  whose: "\n- Each bot has a Fridge of its own, with its own tabs, and there is one called General. Your cards go to yours: that is what \"my fridge\" means in your chat. Only when the user says General, send \`general: true\`; you still keep that card up to date. For another bot's Fridge let that bot make the cards.",
  routine: "offer the user a routine: only they can create it, so give them the name, the time and the instruction to paste (\"Update my dashboard cards: read each one and follow its how\"). It works while your chat has a tab in OpenCode.",
};

exports.WORDS = WORDS;

exports.make = function make(W) {
const NAME = W.skill;
const DESCRIPTION = "Builds and maintains your page in the user's Fridge (their dashboard) with " + W.read + " and " + W.write + ": which card fits what, data formats, layouts and ready recipes. Load it before making a dashboard, adding a card (number, chart, table, calendar, to-do, board, gauge...) or keeping one up to date.";

const BODY = `
The ${W.dashboard} is a page of cards the user looks at for a few seconds. You fill it; the user arranges it.

## How to work

Where tools are called from code (\`execute\`), these are \`tools.rune.${W.read}({...})\` and \`tools.rune.${W.write}({...})\`: no need to search for them.

1. Call \`${W.read}\` (\`{"mine": true}\` for only yours). Reuse a card that already shows the same thing: write it again with its id.
2. Get the data for real: files, commands, web, connected accounts. **Never invent or estimate a figure.** If you cannot get one, say so and leave that card out.
3. Decide what the user will do with each card. No answer, no card. Four to eight cards make a good page.
4. Send all the cards in one \`${W.write}\`. Lines that say REFUSED name the field to correct; send only those again.
5. In each card's \`how\`, write where the data came from: the command, file or address and the filter. That is what you will read next time. If the data gets old, say when in \`fresh\` ("30m", "6h", "1d"): past that, the card warns the user.
6. Tell the user in a line or two what is there. Do not repeat the cards in the chat.

If the user asks for "a dashboard" and nothing else, ask what they want to see at a glance, or propose three to five cards from what you know about them.

## Which card

| To show | type |
|---|---|
${Object.entries(USE).map(([type, use]) => "| " + use + " | `" + type + "` |").join("\n")}

If two would do, take the simpler one. Do not show the same data twice.

## Data formats

${Object.entries(M.FORMATS).map(([type, format]) => "- `" + type + "`: `" + format.replace(/`/g, "") + "`").join("\n")}

Figures are plain numbers (16797.5, not "16,797"): the page writes them for the user's language. \`unit\` goes apart: "$", "%", "GB". \`delta\` is the change: a number, or a text such as "+12%". When falling is good news (cost, errors, waiting time) add \`good: "down"\`.

## Changing part of a card

To add a line, move a card on a board or add this week's point, send \`edit\` instead of \`data\`. What you do not name stays as it is, also what the user changed.

${Object.entries(M.EDITS).map(([type, how]) => "- " + type + ": " + how + ".").join("\n")}

\`remove\` goes first, then \`set\`, then \`add\` (at the end, or at the start with \`top\`). \`keep\` drops the oldest.

\`\`\`json
{"cards": [
  {"id": "tasks", "edit": {"add": ["Send the invoice"], "set": [{"text": "Call Ana", "done": true}]}},
  {"id": "work", "edit": {"set": [{"title": "Landing page", "column": "Done"}]}},
  {"id": "income-by-week", "edit": {"add": [{"label": "W5", "values": [15100]}], "keep": 12}},
  {"id": "followers", "edit": {"add": [512]}}
]}
\`\`\`

## Free cards

\`app\` is a web page you write: whatever HTML, CSS and JavaScript can do. Use it when no other type does the job, not to restyle one that does.

- \`html\` is one text with everything inside: \`<style>\`, markup and \`<script>\`. No outside scripts, styles, fonts or pictures by address (use inline SVG, canvas, \`data:\` or emoji). Write libraries' work by hand.
- Data goes in \`values\`, not in the code. Draw inside \`card.onChange(card => { ... card.values ... })\`: it runs at once and again when the values or the theme change. To update the card later send only \`{"id", "data": {"values": ...}}\`.
- It must look like the rest. The page already has the font, colours and background; style with \`var(--text)\`, \`--strong\`, \`--muted\`, \`--faint\`, \`--surface\`, \`--surface2\`, \`--border\`, \`--accent\`, \`--good\`, \`--warn\`, \`--bad\` and \`--c1\` to \`--c8\` for series, never fixed colours. For canvas read them with \`getComputedStyle(document.documentElement)\`. The card draws the title and its frame: do not repeat them.
- The user resizes cards and the page can be 200 points wide. Use percentages, flex and \`ResizeObserver\`; no fixed widths.
- \`card.save(value)\` keeps any JSON between visits and \`card.saved\` gives it back (null at first). \`localStorage\`, cookies, \`alert\` and pop-ups do not exist here.
- \`card.ask("text")\` sends you a message and \`card.open(url)\` opens a page in the browser, both only inside a press. Links work by themselves.
- It has no internet. For live public data name the hosts in \`hosts\` (\`["api.github.com"]\`) and use \`fetch\`; the user allows them on the card, and the site must accept other origins (CORS). Show something useful before that. Private data or keys never go there: read them yourself and send \`values\`.
- The answer to your write says if the page ran and what failed. Correct it and write again before telling the user it is ready.

\`\`\`json
{"cards": [{"type": "app", "title": "Savings simulator", "w": 6, "h": 6, "data": {
  "values": {"monthly": 200, "rate": 4},
  "html": "<style>main{padding:4px;display:grid;gap:12px}output{font-size:30px;font-weight:600;color:var(--strong)}</style><main><label>Per month <input id=m type=range min=0 max=1000 step=10></label><output id=o></output></main><script>const m=document.querySelector('#m'),o=document.querySelector('#o');const draw=()=>{const r=card.values.rate/1200;let t=0;for(let i=0;i<120;i++)t=(t+ +m.value)*(1+r);o.textContent=Math.round(t).toLocaleString()+' in 10 years'};m.oninput=()=>{draw();card.save({m:m.value})};card.onChange(()=>{m.value=card.saved?.m??card.values.monthly;draw()})</script>"
}}]}
\`\`\`

## Cards that update themselves

Send \`update\` with a card and its code runs without you, on the user's computer, while OpenCode is open. The user reads it and allows it once; until then it does not run, so give the card real data of your own first. Any change to \`update\` asks the user again: get it right, and do not touch it without a reason.

- \`code\` is a JavaScript module for Node: \`await\` works at the top, and so does \`import\` of Node's own modules, but no packages. It ends by calling \`card.save(data)\` with the whole data of the card's type, or \`card.edit({add, set, remove, keep})\` as in Changing part of a card. If something is missing, \`throw new Error("what")\`: the card keeps its last data and the user sees why. Never save a guess or a zero instead.
- \`every\`: "5m", "1h", "1d". As seldom as the data allows. Without it, it runs when the user presses update.
- It starts with everything shut. Name what it needs, and no more: the user reads this list.
  - \`reads\`: whole paths of files or folders. Then \`card.read(path)\` gives a file as text, or use \`node:fs\`. It can never write.
  - \`hosts\`: then \`await fetch("https://...")\`, with method, headers and body. There is no CORS here.
  - \`keys\`: \`{"GITHUB_TOKEN": "api.github.com"}\`. The user types the key when allowing it. In the request write \`{{GITHUB_TOKEN}}\` where it goes; neither you nor the code ever sees it. Never ask for a key in the chat.
  - \`runs\`: each command whole, \`["git", "-C", "D:/app", "log", "--oneline"]\`. Then \`await card.run("git", "-C", "D:/app", "log", "--oneline")\`, exactly the same, gives \`{ok, code, stdout, stderr}\`. Only commands that read. Prefer \`reads\` or \`hosts\` when they do.
- \`card.data\` is what the card shows now, and \`card.history\` the values it has had: \`{"name": [[milliseconds, value]]}\`, with "" as the name in a number card.
- Do the figures by hand once and compare. Afterwards \`${W.read}({id})\` says in \`update.state\` if it waits for the user, works or failed.
- Do not read websites that forbid it, and never automate the user's session on a site.

\`\`\`json
{"cards": [{"type": "number", "title": "Stars of my project", "data": {"value": 128, "label": "stars"}, "how": "GitHub API, stargazers_count",
  "update": {"every": "1h", "hosts": ["api.github.com"],
    "code": "const r = await fetch('https://api.github.com/repos/me/app');\\nif (!r.ok) throw new Error('GitHub answered ' + r.status);\\nconst repo = await r.json();\\ncard.save({ value: repo.stargazers_count, label: 'stars' });"}}]}
\`\`\`

The history of number, gauge, stats, progress, ranking and funnel cards is kept by itself: a number without \`trend\` draws its own. Leave \`trend\` out unless you have older real values.

## Notes

Any card, of any type, can look like a paper note: add \`note\` beside its data. It is how the user gets "notes", "sticky notes", "floating notes" or "like a real fridge". Never program an \`app\` for that: these are real cards, so they can be moved, ticked and updated.

- \`"note": true\`: paper, pinned on the grid like the other cards. \`{"loose": true}\`: the pin is out, so it floats a little turned and the user drags it anywhere. For a page that looks like a fridge, make every card loose.
- \`paper\`: ${M.PAPERS.join(", ")} (theme: the colours of the other cards). Left out, each card gets one. Give one colour to each group. \`turn\`: -14 to 14 degrees, only if asked; each has its own.
- You do not say where a loose note goes: it lies over its place on the grid until the user moves it. Notes read best small: w 3 or 4, one subject each. \`list\`, \`todo\`, \`text\`, \`number\` and \`image\` suit them.
- Only when the user asks. When you update a card leave \`note\` out: it stays as the user has it.

\`\`\`json
{"cards": [
  {"type": "list", "title": "Image: reapi", "tab": "Models", "w": 4, "h": 6, "note": {"loose": true, "paper": "yellow"}, "data": {"items": ["midjourney-v9", "gpt-image-2.4"]}},
  {"type": "list", "title": "Video: reapi", "tab": "Models", "w": 4, "h": 6, "note": {"loose": true, "paper": "blue"}, "data": {"items": ["kling-3-0", "seedance-2-6"]}}
]}
\`\`\`

## Layout

Twelve columns. A height unit is about 50 points: numbers 3, buttons and callouts 3, charts 6, lists and tables 6 to 8, calendars 8.

- Make each row add up to 12, with cards of the same height: 3+3+3+3, 4+8, 6+6, 7+5, 12.
- First what the user looks at every day, then why it moves, then detail.${W.whose}
- One subject per ${W.tab}. A ${W.tab} is made by naming it in \`tab\`.
- Titles say what it is and for when: "Sales this month", not "Card 1" or "Data".
- A card the user moved or resized keeps its place; do not fight it.

## Recipes

Change the subject, keep the shape. (type w×h)

- **Sales or business**: stats 12×3 (income, orders, average ticket, returns) · chart line 8×6 (income by week) · ranking 4×6 (products) · funnel 5×6 (visits to purchase) · table 7×6 (last orders).
- **Social media**: number 3×3 four times (followers, views, saves, replies) · chart column 7×6 (views by post) · heatmap 5×6 (day by hour) · calendar 8×8 (what goes out) · list 4×8 (ideas).
- **A project**: progress 4×4 · countdown 4×4 (delivery) · callout 4×4 (what blocks it) · board 12×7 · timeline 5×7 · table 7×7 (open issues).
- **Code or servers**: status 4×6 · gauge 4×6 twice (disk, memory) · heatmap 12×4 (commits by day) · chart column stacked 6×6 (errors by service) · table 6×6 (last deploys).
- **Personal finances**: stats 12×3 · chart donut 5×6 (spending) · chart area 7×6 (balance) · progress 6×4 (savings goals) · calendar 6×8 (payments).
- **My day**: calendar 7×8 · todo 5×8 · countdown 4×3 (next meeting) · links 4×5 · buttons 4×3 ("Summarise my mail", "Plan tomorrow").
- **Study or health**: progress 4×4 · heatmap 8×4 (days done) · timeline 6×7 (programme) · todo 6×7.

## Example

\`\`\`json
{"cards": [
  {"type": "stats", "title": "This month", "w": 12, "h": 3, "how": "orders.csv, column total, rows of the month",
   "data": {"items": [{"label": "Income", "value": 48210, "unit": "$", "delta": "+12%"}, {"label": "Returns", "value": 14, "delta": 3, "good": "down"}]}},
  {"type": "chart", "title": "Income by week", "w": 8, "h": 6, "how": "orders.csv, sum of total by ISO week",
   "data": {"kind": "line", "labels": ["W1", "W2", "W3", "W4"], "series": [{"name": "Income", "values": [9800, 11200, 12950, 14260]}], "unit": "$"}},
  {"type": "buttons", "title": "Ask me", "w": 4, "h": 6,
   "data": {"items": [{"label": "Compare with last month", "ask": "Compare this month's sales with last month's and tell me what changed."}]}}
]}
\`\`\`

## Keeping it up to date

- When you are asked to update a card, read it with \`${W.read}({id})\`, follow its \`how\`, and send only \`id\` and \`data\` or \`edit\`. Several cards go in one write.
- If a source fails, leave the card as it was and tell the user. Never fill the gap with old or guessed figures.
- The user ticks, adds, rewords and deletes the lines of a \`todo\` or a \`list\` (those they add say \`by: "user"\`), rewrites a \`text\`, and moves cards on a \`board\`. Read the card before you rewrite it, and prefer \`edit\`.
- If the figures always come out the same way (a file, a command, a public address, an account with a key), write the code that gets them (see Cards that update themselves). It is free and exact.
- When it takes judgement (a summary, ideas, what is important), ${W.routine}
- Remove your own cards when they stop being useful, and say so.
- Passwords, keys and tokens never go on a card.
`;

const text = "---\nname: " + NAME + "\ndescription: " + JSON.stringify(DESCRIPTION) + "\n---\n\n# " + W.title + "\n" + BODY;
// Only a change key for the skill. charCodeAt on a long string costs more with every call in Psychoscript,
// so this splits once and hashes single-character strings instead.
const chars = text.split("");
let sum = 7;
for (let i = 0; i < chars.length; i += 1) {
  sum = (sum * 31 + chars[i].charCodeAt(0)) % 4294967291;
}

return { NAME, text, body: BODY, version: String(text.length) + "-" + String(sum) };
};

// Bots' own guide, written when something first reads it: most starts need only its version, and Fridge nothing.
let own = null;
for (const key of ["NAME", "text", "body", "version"]) {
  Object.defineProperty(exports, key, { enumerable: true, get: () => (own ??= exports.make(WORDS))[key] });
}
