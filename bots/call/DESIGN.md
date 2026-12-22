# rune-call · diseño "teléfono" y contrato de implementación

El diseño visual está hecho: `public/index.html` + `public/style.css` (no los cambies salvo un bug real; si hace falta un hook nuevo, añade una clase o atributo y dilo).
Inspiración: pantalla de llamada vertical, subtítulo flotante arriba, bot grande en el centro, botón de llamar/colgar abajo al centro, el **bot real de rune-bots abajo a la derecha** (toca para cambiar de bot).

## Estados que pinta el CSS

| Hook | Valores | Quién lo pone |
|---|---|---|
| `#phone[data-state]` | `idle` · `connecting` · `connected` | app.js (evento `state` de CallClient) |
| `#phone[data-agent]` | `idle` · `listening` · `thinking` · `speaking` | app.js (evento `agentState`) |
| `#phone` style `--bot` | color hex del bot | app.js al elegir bot |
| `#phone.captions-off` | clase | botón `#toggleCaption` |
| `#mute[aria-pressed]`, `#speaker[aria-pressed]` | `true/false` | app.js |
| `.bot-row[aria-current]` | `true` en el bot elegido | app.js |
| `#voiceProvider button[aria-checked]` + `#talker button[aria-checked]` | voz `fish`/`elevenlabs`/`openai` + quién habla `provider`/`opencode` → proveedor guardado `fish`/`opencode`/`elevenlabs`/`openai` | app.js |

El botón `#call` cambia solo de icono/color con `data-state` (verde llamar → rojo colgar).

## Datos de los bots reales (rune-bots)

Fuente: base de Rune `opencode.sqlite` en el directorio de datos de Rune (Windows `%APPDATA%\rune-opencode`; Linux `$XDG_DATA_HOME/rune-opencode`, por defecto `~/.local/share/rune-opencode`; macOS `~/Library/Application Support/rune-opencode`), tabla `state`, fila `name='plugin.bots' AND key='bots'`, `value` = JSON `{ "<botId>": BotRecord }`.
Se abre la base real en **solo lectura** (`node:sqlite` `DatabaseSync`); solo si eso falla se copian `opencode.sqlite` y `opencode.sqlite-wal` a un directorio temporal y se abre la copia. Nunca escribas en la base real.
Campos que se exponen (lista blanca, nada más): `id, name, description, avatarId, material, color, model, pinned`.
Ejemplo real: `bot-fuzzy-nyx` → `{name:"Fuzzy Nyx", description:"Universe Commander", avatarId:"cat", material:"fuzzy", color:"#2b2b33", model:"opencode-go/hy4-flash"}`.
Respaldo si falla la base: frontmatter de `%USERPROFILE%\.config\opencode\agents\bot-*.md` (`description`, `model`, `color`; nombre desde el id; avatarId `cat`).

## API (server.mjs, loopback)

- `GET /api/runebots` → `[{id,name,description,avatarId,material,color,model,pinned}]` (fijados primero). Lee la base una vez, al abrir la página de llamada; esa instantánea sirve para toda la llamada (sin caché temporal ni sondeo). Para ver un cambio hecho en Rune, recarga la página.
- `POST /api/session` body `{ runeBotId, provider: "fish"|"opencode", model? }` (cabecera `x-rune-call: 1` como hoy).
  - Modelo que piensa = `model` si está en la lista de modelos de OpenCode, si no `bot.model`.
  - `provider:"fish"` → agente nativo (FISH_AGENT_ID / bot `default` de bots.json); `answers.setModel(session, modeloQuePiensa)` para la herramienta think_with_opencode.
  - `provider:"opencode"` → agente con `customLlm:true` de bots.json, `llm_extra_body:{model: modeloQuePiensa}`.
  - El body antiguo `{botId, model}` debe seguir funcionando (tests existentes).
- Lo demás no cambia: `/api/models`, `/api/answers/:sid`, `/api/end/:sid`.

## Avatar (public/botavatar.js, ES module del navegador)

Port del renderizador de rune-bots (`context/bots/avatar.js`, `motion.js`, `frame.js`, `oba_rigs.js`, `oba_rig_*.js`, CommonJS) a ES modules del navegador en `public/avatar/` sin dependencias:

```js
export function renderBotAvatar({ avatarId, material, color }, { size = 256, pose = 'idle', time = 0 } = {}) // -> string <svg…>
export function mountAvatar(el, bot, { size = 256, animate = true } = {}) // -> { setPose(pose), destroy() }
```
`pose`: `idle | listening | thinking | speaking` (mapear a las poses que tenga el rig; si no hay equivalente, `idle`). Animación con `requestAnimationFrame` a ~12 fps (8 en Linux), pausada si `document.hidden`. Cada pose se dibuja una vez como bucle de 3 s en una tira de canvas y se reproduce de ida y vuelta.

## Interacción (public/app.js + public/callclient.js)

- Al cargar: `/api/runebots` + `/api/models`. Bot por defecto: el primero de la lista. Recuerda el último en `localStorage`.
- Pintar bot: `--bot`, `#botName`, `#timer` (descripción cuando no hay llamada), avatares en `#stageAvatar` (grande), `#chipAvatar` (chip) y filas de `#botList`.
- `#botChip` abre `#botSheet` (lista con avatar, nombre, descripción, modelo corto). Elegir cierra la hoja. Deshabilitado durante una llamada.
- `#settings` y `#brainBtn` abren `#brainSheet`: segmented `#voiceProvider` (fish/elevenlabs/openai) y `#talker` (provider/opencode; opencode solo con la voz de Fish, si no `#talkerNote`) y `#model` (lista de `/api/models`, preseleccionado `bot.model`). Etiqueta `#modelLabel`: "Modelo para pensar" (fish) / "Modelo que responde" (opencode). Texto `#brainHint` acorde.
- `#call`: si `idle` → `CallClient.start({ runeBotId, provider, model })`; si no → `stop()`. `#callHint`: "Toca para llamar" / "Llamando…" / "Toca para colgar". `#close` cuelga.
- Llamada conectada: `#timer` muestra mm:ss; `#stateLabel` según `agentState` (Escuchando… / Pensando… / Hablando… / En línea).
- `transcript`: frases del agente → `#captionText`; todas → `#log` (`.b.agent` / `.b.you`).
- `answer` (respuesta larga de OpenCode) → `.b.ans` en `#log` (`.ah` cabecera "🧠 modelo · pregunta", `.at` texto con `textContent`, nunca innerHTML) y suma en `#answersBadge` (visible si >0). `#answersBtn` y `#openChat` abren `#chatSheet` y ponen la insignia a 0.
- `#mute` → micrófono; `#speaker` → `muted` en los `<audio data-agent>`; `#toggleCaption` → `.captions-off`.
- `#scrim` o `Escape` cierran la hoja abierta. Solo una hoja a la vez.
- `#txt` envía texto con `CallClient.sendText` cuando hay llamada.

## Reglas

- Sin dependencias nuevas ni build. Node ≥ 22 (`node:sqlite`).
- No muestres ni registres `sessionId`, `directory`, `instructions` ni nada fuera de la lista blanca.
- `node test/*.test.mjs` debe seguir pasando.
