// The row in the sidebar that opens the boards, and the list under it, which the user can fold. Bots and Fridge draw the same.
const ui = require("@opencode/ui");

/** `items` as drawn, in one text: what a memo has to know. */
exports.key = (side) => JSON.stringify([side.open, side.count, side.items.map((item) => [item.id, item.name, item.count, item.look])]);

/** What the dots of the row offer. */
exports.menu = async function menu(side, service) {
  const { t } = side;
  const waiting = side.waiting();
  const picked = await service.OpenAsync({ anchorKey: side.menuKey, label: t("dashboard.menu"), items: [
    ...(side.items.length > 1 ? [
      { id: "list", title: t("dashboard.menu.list"), checked: side.open },
      { kind: "separator" },
    ] : []),
    { id: "add", title: side.addTitle, icon: "plus" },
    ...(waiting === 0 ? [] : [{ id: "update", title: t("dashboard.menu.all"), icon: "refresh", detail: String(waiting) }]),
    { id: "full", title: t("dashboard.full"), icon: "outline-maximize" },
    { kind: "separator" },
    { id: "hide", title: t("dashboard.hide"), icon: "outline-eye-slash" },
  ] });
  ({ list: () => side.fold(!side.open), add: side.add, update: side.update, full: side.full, hide: side.hide })[picked]?.();
};

/**
 * @param {any} side { t, count, open, items: [{ id, name, count, look?, mark?(), press() }], press(), fold(open), menuKey,
 *   service() the host's Menu, waiting() how many cards an update can bring something to, addTitle, add(), update(), full(), hide() }
 *   `mark` draws what goes before a name; `look` changes when that does
 */
exports.draw = function draw(side) {
  const { t } = side;
  const line = (key, height, left, name, count, press, before, after) => ui.row({ key, w: "full", h: height, pl: left, pr: 6, gap: 8, align: "center", radius: 6, hover: "surface-hover", role: "button", focusable: true, label: name, onPress: press }, [
    ...before,
    ui.box({ key: "text", grow: 1, w: 0, minW: 0 }, [ui.text(name, { key: "t", size: 13, color: "text-base", noWrap: true, truncate: true })]),
    ...(count === 0 ? [] : [ui.text(String(count), { key: "n", size: 11, color: "text-weaker" })]),
    ...after,
  ]);
  // One line would say the same as the row above it.
  const folds = side.items.length > 1;
  const open = folds && side.open;
  const tool = (key, icon, label, onPress, more) => ui.iconButton({ key, icon, variant: "ghost-muted", size: "small", label, onPress, ...more });
  return ui.col({ key: "fridge", w: "full", px: 4, pt: 4 }, [
    line("dashboard", 28, 6, t("dashboard.title"), open ? 0 : side.count, side.press, [ui.icon("fridge", { key: "i", size: 15, color: "text-weak" })], [
      ...(folds ? [tool("dash-fold", open ? "chevron-down" : "chevron-right", t(open ? "dashboard.fold" : "dashboard.unfold"), () => side.fold(!open))] : []),
      tool(side.menuKey, "outline-dots", t("dashboard.menu"), () => task.spawn(() => exports.menu(side, side.service())), { menuTrigger: true }),
    ]),
    ...(open ? side.items.map((item) => line("b:" + item.id, 28, 29, item.name, item.count, item.press, [item.mark === undefined ? ui.icon("dashboard", { key: "m", size: 14, color: "text-weaker" }) : item.mark()], [])) : []),
  ]);
};
