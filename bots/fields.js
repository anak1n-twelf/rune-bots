/**
 * A text field's editor that starts with `text`. After the plugin reloads, OpenCode hands each new editor the text one
 * of the earlier ones had, matched by the order they are made in: the name of one bot landed in the panel of another.
 * @param {any} ctx
 * @param {string} text
 */
exports.create = function create(ctx, text) {
  const editor = ctx.CreateEditor(text);
  if (editor.Text() !== text) {
    editor.SetText(text);
  }
  return editor;
};
