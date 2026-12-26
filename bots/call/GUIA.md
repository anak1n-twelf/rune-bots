# Guía: conectar rune-call con Fish Audio (paso a paso)

[English](GUIDE.md) · [Guía para agentes (todos los proveedores)](AGENT_SETUP_GUIDE.es.md) · [Notas de implementación](IMPLEMENTATION.md)

Los nombres de menús de Fish salen de su documentación (docs.fish.audio); si algo se ve distinto en tu panel, avísame.

Esta página cubre solo el proveedor **Fish Audio**. `bots/call/` también habla OpenAI Realtime/GPT-Live, ElevenLabs y Grok/xAI; para esos proveedores mira la [Guía para agentes](AGENT_SETUP_GUIDE.es.md). Los comandos se ejecutan desde la raíz del repo; la carpeta de llamadas es `bots/call`.

**La configuración no necesita túnel.** Las partes 1 y 2 te dan una llamada que funciona *y* un bot que puede usar OpenCode; no hay nada escuchando en un puerto público.

| Lo que quieres | Voz | Cerebro | Túnel |
| --- | --- | --- | --- |
| Parte 1 — solo hablar con tu agente de Fish | Fish Voice Agent | El modelo propio del agente | No |
| Parte 2 — agente de Fish + tu bot de OpenCode (**recomendado**) | Fish Voice Agent | Tu bot local de OpenCode, con la **Client Tool** `think_with_opencode` | No |

## Parte 1: llamar a tu agente de Fish (sin OpenCode)

1. **Publica el agente.** En fish.audio › Voice Agents, abre tu agente y pulsa *Publish*. Las sesiones usan siempre la versión publicada; sin publicar da error 409.
2. **Copia el Agent ID** (está en la URL del agente o en su pestaña Deploy).
3. **Crea una API key** en fish.audio › API Keys. Es secreta: va solo en Rune **Ajustes › Bots › Voice Calls** (recomendado) o en el `.env` de la carpeta de datos del plugin, nunca en chat ni en la página.
4. En Rune pega las claves en **Ajustes › Bots › Voice Calls**. A mano, copia `bots/call/.env.example` como `.env` en la carpeta de datos del plugin (`%APPDATA%\rune-opencode\plugin-data\bots` en Windows, `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` en Linux) y rellena:

   Solo para un servidor standalone lanzado sin `RUNE_CALL_DATA_DIR`: copia `bots/call/.env.example` a `bots/call/.env`.
   ```
   FISH_API_KEY=tu_key
   FISH_AGENT_ID=tu_agent_id
   ```
5. Arranca el servidor y abre la página:
   ```powershell
   node bots/call/server.mjs
   ```
   En macOS/Linux el mismo comando funciona desde bash/zsh. Abre http://127.0.0.1:8787/ en Chrome o Edge, pulsa 📞 y permite el micrófono.

   También puedes lanzarlo desde **Rune**: Ajustes › Bots, el icono verde de teléfono o la paleta de comandos. Rune arranca el servidor por su cuenta: para antes cualquier `node bots/call/server.mjs` suelto para que el puerto 8787 quede libre (`EADDRINUSE`).
6. Si falla, abre http://127.0.0.1:8787/api/check: `status: 200` = key válida, `401` = key mala. Un `409` al llamar = agente sin publicar; `402` = sin créditos; `429` = líneas ocupadas.

Eso ya es una llamada completa. La parte 2 es lo que permite que ese mismo agente use tu bot de OpenCode.

## Parte 2: conectar tu agente de Fish con OpenCode (Client Tools — recomendado)

Fish no necesita llegar a tu máquina. El **navegador es el host de la herramienta**: Fish pide a la página que ejecute la herramienta por la conexión de voz de LiveKit, la página llama al servidor local y la respuesta vuelve por esa misma conexión. Sin URL pública y sin puertos expuestos: solo el servidor local en 8787.

### 2.1 Añadir la Client Tool en Fish

1. En fish.audio › **Voice Agents**, abre tu agente y entra en **Tools**.
2. Añade una herramienta llamada **`think_with_opencode`** de tipo **Client Tool** (no webhook ni herramienta de servidor).
3. Parámetros:
   - **`question`** — `string`, **obligatorio**: lo que el usuario quiere saber o hacer.
   - **`context`** — `string`, opcional: una o dos frases de contexto de la conversación.
4. Deja activado **wait for response** para que el agente diga en voz alta el resultado de la herramienta.
5. Ponle una descripción como *"Pregunta a OpenCode, el asistente de código, sobre el código, los proyectos o los archivos del usuario."*
6. **Vuelve a publicar el agente.** Las herramientas nuevas no cuentan hasta publicar.

### 2.2 Arrancar el servidor y llamar

Usa el mismo servidor que en la parte 1 (`FISH_API_KEY` + `FISH_AGENT_ID` en el `.env` de la carpeta de datos del plugin — `bots/call/.env` solo standalone — luego `node bots/call/server.mjs`, o lánzalo desde Rune) y llama desde la página. Elige tu agente de Fish como proveedor de voz; el bot que selecciones aporta el agente de OpenCode que piensa.

### 2.3 Qué pasa en una llamada

1. Tu micrófono va al Fish Voice Agent, que hace la escucha, los turnos, las interrupciones y la voz.
2. Cuando el agente decide que necesita código o conocimiento del proyecto, llama a `think_with_opencode` con `question` (y opcionalmente `context`).
3. Fish entrega un evento `client_tool.call` por LiveKit; `public/callclient.mjs` lo recoge.
4. La página llama al servidor local: `POST /api/fish/think/:sid`.
5. El servidor ejecuta el **agente real de OpenCode** del bot de Rune seleccionado — sus herramientas, skills, carpeta de proyecto y tarjetas de aprobación — en la sesión de esa llamada.
6. Un resumen corto vuelve a la página y se envía a Fish como `client_tool.result`, así que el agente lo dice en voz alta. La respuesta completa aparece en el chat de la llamada; se recorta a ~600 caracteres y sin código para que se pueda leer en voz alta.

Añade esto al prompt del agente si no usa la herramienta por su cuenta:

> Cuando el usuario pregunte algo de código, de sus proyectos o de sus archivos, confirma el proyecto y la tarea y usa `think_with_opencode`. Di la tarea en una frase corta antes de llamarla. Cuando llegue el resultado, lee solo el resumen en una o dos frases y menciona que el detalle está en el chat. Nunca leas código en voz alta.

### 2.4 Comprobar que funciona

Pregunta algo que necesite el proyecto, por ejemplo "pídele a OpenCode que diga qué pone el README de este proyecto". Una respuesta real con contexto del proyecto significa que el circuito funciona. Si no:

| Síntoma | Causa | Arreglo |
| --- | --- | --- |
| El agente nunca llama a la herramienta, o dice la sintaxis de la llamada en voz alta (`call:think_with_opencode{...}`) | Falta la herramienta, se añadió como **webhook** (no como Client Tool) o no republicaste el agente | Vuelve a añadirla como **Client Tool** (`question` obligatorio, `context` opcional) y pulsa **Publish**. Un webhook con URL vacía nunca responde por el canal de voz |
| La llamada llega pero el agente dice que no puede acceder al hardware/archivos o responde genérico | En builds anteriores la pregunta llegaba vacía (el campo `params` del protocolo no se leía) o el bot real no resolvía en Linux (ruta de la base de datos) | Actualiza el plugin, recarga con **Settings › Extensions › Plugins › bots › Reload** y confirma en `rune-call-diag.log` los eventos `client_tool: call` y `client_tool: result` con `ok:true` |
| "No pude hacerlo ahora mismo" | La página no llegó al servidor local o OpenCode no está disponible | Mira http://127.0.0.1:8787/api/health (`think: true`) y la consola del servidor; define `OPENCODE_CLI` si el CLI está en otro sitio |
| El bot responde pero sin contexto del proyecto | El bot elegido no tiene carpeta de proyecto o agente asociado | Elige en la página el bot de Rune dueño del proyecto |

El CLI de OpenCode es necesario en esta parte (por defecto en Windows: `OpenCode Rune\opencode-cli.exe` o `ai.opencode.desktop\opencode-cli.exe` bajo `%LOCALAPPDATA%\Programs`, y si no `opencode` en el PATH; en Linux/macOS `opencode` desde el PATH; define `OPENCODE_CLI` en el `.env` de la carpeta de datos del plugin — o `bots/call/.env` standalone — solo si está en otro sitio). No hace falta `npm install`.

Eso es toda la configuración: la parte 1 da la llamada, la parte 2 deja que el agente use el bot, y solo se necesita la clave del proveedor.

## Seguridad

- La key de Fish solo vive en el `.env` de la carpeta de datos del plugin (o `bots/call/.env` standalone; ya ignorado por git).
- Las partes 1 y 2 no abren ningún puerto público: el servidor escucha en `127.0.0.1:8787` y la página habla con él en local.
- En toda llamada la respuesta larga se queda en el chat, resumida a ~600 caracteres y sin código antes de decirse en voz alta.
