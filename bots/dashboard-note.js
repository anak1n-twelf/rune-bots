// Notes: a card the user wants as a sheet of paper. With its pin in, it is on the grid like any other card and no hand moves
// it. With the pin out it lies on the page where they leave it, over the others if they want, and turned a little.
// dashboard-view.js draws what is written on it. It is kept in `card.note`, which only the user's hands change:
// { free?: true, at: { columns: [x, y] }, turn?, z?, paper? }. `x` goes from 0, the left edge, to 1, so a wider page keeps the order.
const M = require("./dashboard-model");

const N = {};
N.MAX_TURN = 14;
N.PAPERS = { yellow: "#f8ebae", pink: "#f8d3dc", blue: "#cfe3f5", green: "#d7ebc6", orange: "#f8dcb8", white: "#fbfaf6", theme: null };
const COLOURED = ["yellow", "blue", "pink", "green", "orange"];

/** A web page cannot be turned or written in ink. */
const fixed = (card) => card.type === "app" || card.type === "betterui";

/** A number of its own for each card, always the same. */
function luck(id, salt) {
  let n = 2166136261 ^ salt;
  for (const letter of id) {
    n = Math.imul(n ^ letter.charCodeAt(0), 16777619);
  }
  n = Math.imul(n ^ (n >>> 15), 2246822507);
  return ((n ^ (n >>> 13)) >>> 0) / 4294967296;
}

N.is = (card) => card.note !== undefined && card.note !== null;
N.free = (card) => card.note?.free === true; // its pin is out
N.placed = (card) => N.free(card) && Object.keys(card.note.at ?? {}).length > 0; // the user left it somewhere; until then it lies over its place on the grid
/** How a bot is told about it. */
N.say = (card) => (N.is(card) ? { paper: N.paper(card), loose: N.free(card), turn: N.turn(card) } : undefined);
/**
 * The angle of a note held by its lower left corner, once the hand has gone `dx`, `dy` from where it took it. The note
 * hangs from the middle of its top, so the corner stays under the hand. Almost straight is straight.
 */
N.swing = (turn, width, height, dx, dy) => {
  const start = Math.atan2(height, -width / 2) + (turn * Math.PI) / 180;
  const reach = Math.hypot(width / 2, height);
  const moved = Math.atan2(Math.sin(start) * reach + dy, Math.cos(start) * reach + dx) - start;
  const near = Math.atan2(Math.sin(moved), Math.cos(moved)); // the short way round
  const angle = Math.max(-N.MAX_TURN, Math.min(N.MAX_TURN, turn + (near * 180) / Math.PI));
  return Math.abs(angle) < 0.7 ? 0 : Math.round(angle * 10) / 10;
};

N.fixed = fixed;
N.turn = (card) => (fixed(card) || !N.free(card) ? 0 : card.note?.turn ?? Math.round((luck(card.id, 7) * 2 - 1) * (card.w >= 9 ? 0.6 : card.w >= 6 ? 1.2 : 2.2) * 10) / 10);
N.paper = (card) => (fixed(card) ? "theme" : N.PAPERS[card.note?.paper] !== undefined ? card.note.paper : card.type === "image" ? "white" : COLOURED[Math.floor(luck(card.id, 3) * COLOURED.length)]);

/** Where the notes are on a page `width` wide. One that was never moved at this width goes by where it is at another. */
N.places = (cards, cols, cell, width) => Object.fromEntries(cards.map((card) => {
  const span = M.span(card.w, cols);
  const w = span * (cell + M.GAP) - M.GAP;
  const [x, y] = card.note.at?.[cols] ?? Object.values(card.note.at)[0];
  return [card.id, { left: x * Math.max(0, width - w), top: y, width: w, height: card.h * (M.ROW + M.GAP) - M.GAP, w: span, h: card.h }];
}));

N.keep = ({ left, top, width: w }, width) => [width - w <= 0 ? 0 : Math.round(Math.max(0, Math.min(1, left / (width - w))) * 1e6) / 1e6, Math.max(0, Math.round(top))];
N.change = (doc, id, change) => ({ ...doc, cards: doc.cards.map((card) => (card.id === id ? { ...card, note: M.given({ ...card.note, ...change }) } : card)) });
/** With the pin out, at the front and in this place. */
N.put = (doc, id, place, cols, width) => N.change(doc, id, { free: true, at: { ...doc.cards.find((card) => card.id === id)?.note?.at, [cols]: N.keep(place, width) }, z: N.top(doc.cards) });
/** Ordinary cards again. Their paper is not kept. */
N.back = (doc, ids) => ({ ...doc, cards: doc.cards.map((card) => (ids.includes(card.id) ? { ...card, note: undefined } : card)) });
N.top = (cards) => Math.max(0, ...cards.map((card) => card.note?.z ?? 0)) + 1;

module.exports = N;
