// The skills a bot may use, when only the chosen ones are allowed: a filter, and one row with a switch for each skill.
const ui = require("@opencode/ui");
const Model = require("./model");

const NOTE = { size: 12, color: "text-weak", wrap: true };
// Filtering swaps the rows at once: a hundred of them sliding over each other cannot be read.
const STILL = { enter: "none", exit: "none", layout: false };
const SHOW = ["all", "on", "off"];

// Which of them the list shows. It belongs to one bot: another bot starts on all of them.
let shown = { bot: null, id: "all" };

const nameOf = (skill) => String(skill.name ?? skill.id);

/** The skills of the server's answer that can be listed, by name. */
function usable(list) {
  return list
    .filter((skill) => typeof skill === "object" && skill !== null && typeof skill.id === "string")
    .sort((a, b) => nameOf(a).toLowerCase().localeCompare(nameOf(b).toLowerCase()));
}

/** Whether the user's settings block this skill for every agent; as in OpenCode, the last rule that matches decides. */
function blocked(skill, rules) {
  // Those that come with OpenCode or a server are blocked by OpenCode itself where they have no use, which changes by window.
  if (String(skill.path ?? "").startsWith("skill://")) {
    return false;
  }
  const rule = [...rules].reverse().find(({ resource }) => {
    const parts = String(resource).split("*");
    const { id } = skill;
    return parts.length === 1 ? id === resource : id.startsWith(parts[0]) && id.slice(parts[0].length).endsWith(parts[parts.length - 1]);
  });
  return rule?.effect === "deny";
}

/** Those with every word of `query`; the ones that have them all in the name go first. */
function matching(skills, query) {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) {
    return skills;
  }
  const has = (text) => words.every((word) => text.toLowerCase().includes(word));
  const named = skills.filter((skill) => has(nameOf(skill) + " " + skill.id));
  return named.concat(skills.filter((skill) => !named.includes(skill) && has(nameOf(skill) + " " + skill.id + " " + String(skill.description ?? ""))));
}

function set(deps, bot, id, on) {
  // The record as it is now: two quick presses come before the panel is drawn again.
  const now = (deps.getBots()[bot.id] ?? bot).skills ?? [];
  const next = now.filter((existing) => existing !== id);
  if (on) {
    next.push(id);
  }
  deps.saveBot(bot.id, { skills: next }, true);
}

function row(deps, bot, skill, on) {
  const { id } = skill;
  const about = Model.oneLine(skill.description);
  return ui.row({ key: "skill-" + id, ...STILL, w: "full", gap: 12, py: 10, align: "center" }, [
    // The words take the press too; the switch keeps its own, so one press never counts twice.
    ui.col({ key: "words", grow: 1, w: 0, minW: 0, gap: 2, cursor: "pointer", help: about === "" ? undefined : Model.preview(about, 400), onPress: () => set(deps, bot, id, !on) }, [
      ui.text(nameOf(skill), { key: "name", size: 13, weight: "medium", color: "text-strong", noWrap: true, truncate: true }),
      ...(about === "" ? [] : [ui.text(Model.preview(about, 200), { key: "about", size: 12, color: "text-weak", wrap: true, maxLines: 2 })]),
    ]),
    ui.switch({ key: "on", checked: on, label: nameOf(skill), onChange: (event) => set(deps, bot, id, event.checked === true) }),
  ]);
}

/** @param {any} deps @param {any} view @param {any} bot @param {any} field the filter's editor @param {any[]} list @param {any[]} rules the user's rules about skills @param {string | undefined} err @param {string} read the version of `list` */
function body(deps, view, bot, field, list, rules, err, read) {
  const { t } = deps;
  if (shown.bot !== bot.id) {
    shown = { bot: bot.id, id: "all" };
  }
  const chosen = new Set(bot.skills ?? []);
  const known = usable(list);
  // One this bot has on stays: a bot's rule wins over the settings, so it has to be possible to turn it off here.
  const skills = known.filter((skill) => chosen.has(skill.id) || !blocked(skill, rules));
  const hidden = known.length - skills.length;
  if (known.length === 0) {
    return ui.text(err ?? t("skills.none"), NOTE);
  }
  const query = field.Text().trim();
  const active = skills.filter((skill) => chosen.has(skill.id)).length;
  const counts = { all: skills.length, on: active, off: skills.length - active };
  const tabs = SHOW.map((id) => ui.button({
    key: "show-" + id,
    text: t("skills.show." + id, { count: counts[id] }),
    variant: shown.id === id ? "neutral" : "ghost",
    size: "small",
    onPress: () => {
      shown = { bot: bot.id, id };
      deps.changed.Fire();
    },
  }));
  // Apart from the other fields of the tab: a keystroke in one of them does not build a hundred rows.
  const rows = view.Memo("skills:" + bot.id, [deps.version(), read, shown.id, query].join("|"), () => {
    const visible = matching(skills, query).filter((skill) => shown.id === "all" || chosen.has(skill.id) === (shown.id === "on"));
    if (visible.length === 0) {
      return ui.text(t(query === "" && shown.id === "on" ? "skills.noneOn" : "skills.noMatch"), { key: "none", ...NOTE });
    }
    return ui.col({ key: "rows", w: "full", gap: 0 }, visible.flatMap((skill, i) => [
      ...(i === 0 ? [] : [ui.divider({ key: "line-" + skill.id, ...STILL })]),
      row(deps, bot, skill, chosen.has(skill.id)),
    ]));
  });
  return ui.col({ key: "skills", w: "full", gap: 8 }, [
    ui.field({ key: "skillSearch", editor: field, icon: "magnifying-glass", w: "full", placeholder: t("skills.search"), clearable: true }),
    ui.row({ key: "show", w: "full", gap: 4, wrap: true }, tabs),
    rows,
    ...(hidden === 0 ? [] : [ui.text(t("skills.hidden", { count: hidden }), { key: "hidden", ...NOTE })]),
  ]);
}

module.exports = { blocked, body, matching, usable };
