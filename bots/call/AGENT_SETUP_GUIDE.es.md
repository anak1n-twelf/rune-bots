# Guía de configuración de llamadas de voz (para agentes OpenCode y usuarios)

> **Para qué sirve:** esta guía está escrita para que un **agente OpenCode** (o un usuario directamente) pueda configurar, probar y diagnosticar **Rune-Bots Voice Calls** (`bots/call/`) paso a paso.
>
> **Cero túneles:** los cuatro proveedores ejecutan la herramienta de OpenCode (`think_with_opencode`) **como Client Tool dentro del navegador**. No hacen falta túnel, ni URL pública, ni secreto de puente para que una llamada funcione. Solo claves de API.

## Pega esto en un agente OpenCode

```text
Ayúdame a configurar Rune-Bots Voice Calls (bots/call/) en este repositorio siguiendo paso a paso bots/call/AGENT_SETUP_GUIDE.es.md.
Contexto: SO <Windows|Linux|macOS>; proveedor que quiero <Fish Audio|OpenAI|Grok|xAI|ElevenLabs>; llamaré desde <dentro de Rune|navegador independiente>.
Reglas:
- Lee primero la guía y luego pídeme solo lo que falte (claves de API, IDs de agente).
- Nunca imprimas, repitas, registres ni subas secretos: las claves van en Rune Ajustes › Bots › Voice Calls (recomendado), o a mano en `.env` dentro de la carpeta de datos del plugin (`%APPDATA%\rune-opencode\plugin-data\bots` en Windows; `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` en Linux), y en ningún otro sitio. `bots/call/.env` es solo para un servidor standalone lanzado sin `RUNE_CALL_DATA_DIR`.
- Todo va por loopback: no expongas el puerto 8787 públicamente ni abras ningún otro puerto.
- Comprueba el puerto 8787 antes de arrancar nada; no dejes nunca un segundo server.mjs en marcha.
- Dame un comando o una URL exacta por paso, y si algo falla, para y explícamelo.
```

**Otros documentos:** [Versión en inglés de esta guía](AGENT_SETUP_GUIDE.md) · [Guía paso a paso de Fish Audio](GUIA.md) · [Notas de implementación](IMPLEMENTATION.md)

---

## 1. Resumen rápido

Rune-Bots Voice Calls permite hablar en tiempo real con cualquiera de tus bots dentro de OpenCode Rune (con la herramienta `bots_call`, el icono verde de teléfono o la paleta de comandos) o de forma independiente en `http://127.0.0.1:8787/`.

**Proveedores de voz compatibles: ninguno necesita túnel:**
| Proveedor | Variables de entorno necesarias | Ideal para |
| --- | --- | --- |
| **OpenAI** (Realtime y GPT-Live) | `OPENAI_API_KEY` | Configuración más simple; WebRTC y la herramienta nativa `think_with_opencode` |
| **Grok / xAI** | `XAI_API_KEY` | Agente de voz rápido por WebSocket; 5 voces integradas de xAI |
| **ElevenLabs** (Agents) | `ELEVENLABS_API_KEY` + `ELEVENLABS_AGENT_ID` | Voces multilingües de alta calidad |
| **Fish Audio** (por defecto) | `FISH_API_KEY` + `FISH_AGENT_ID` | Clonación de voz y Fish Voice Agents |

---

## 2. Cómo funciona el camino sin túnel (Client Tools)

El navegador **es** el host de la herramienta: el proveedor de voz pide a la página que ejecute `think_with_opencode`, la página llama al servidor local y la respuesta vuelve al proveedor por el mismo canal en tiempo real. No hay nada escuchando en un puerto público.

| Proveedor | Dónde se ejecuta `think_with_opencode` | Ruta local que llama la página | Variables |
| --- | --- | --- | --- |
| **OpenAI** (Realtime y GPT-Live) | `public/openai-provider.mjs` (tool call → fetch local) | `POST /api/openai/think/:sid` | `OPENAI_API_KEY` |
| **Grok / xAI** | `public/grok-provider.mjs` (tool call → fetch local) | `POST /api/grok/think/:sid` | `XAI_API_KEY` |
| **ElevenLabs Agents** | `public/elevenlabs-provider.mjs` → `clientTools: { think_with_opencode }` del SDK WebRTC | `POST /api/elevenlabs/think/:sid` | `ELEVENLABS_API_KEY` + `ELEVENLABS_AGENT_ID` |
| **Fish Audio** (Fish Agent con Client Tool) | `public/callclient.mjs` por LiveKit (`client_tool.call` → `client_tool.result`) | `POST /api/fish/think/:sid` | `FISH_API_KEY` + `FISH_AGENT_ID` |

---

## 3. Comprobación de requisitos (paso 1 del agente)

Antes de configurar, un agente OpenCode debería verificar:

1. **Node.js 20+** (se recomienda Node **22+**: `lib/runebots.mjs` lee la lista de bots con `node:sqlite` y, en versiones anteriores, recurre a leer el frontmatter de `bot-*.md`):
   ```powershell
   node -v
   ```
2. **No hace falta `npm install`:** el servidor de `bots/call/` no usa ningún paquete de npm (solo módulos `node:*`). La interfaz del navegador carga `livekit-client@2.26.2` y `@elevenlabs/client@0.16.0` desde sus propias copias en `public/vendor/` (versiones fijadas con hashes de integridad en `public/vendor/README.md`); no usa ningún CDN.
3. **CLI de OpenCode** (necesaria para `think_with_opencode`):
   - Por defecto en Windows: la `opencode-cli.exe` integrada, probada en este orden: `%LOCALAPPDATA%\Programs\OpenCode Rune\opencode-cli.exe`, `%LOCALAPPDATA%\Programs\ai.opencode.desktop\opencode-cli.exe`, `%LOCALAPPDATA%\Programs\ai.opencode.desktop\resources\opencode-cli.exe`; si no existe ninguna, `opencode` en el PATH
   - Por defecto en Linux/macOS: `opencode` en el PATH. Define `OPENCODE_CLI=/ruta/a/opencode` en el `.env` de la carpeta de datos del plugin (standalone: `bots/call/.env`) solo si no está en el PATH.
4. **Nada más.** Ni binario de túnel ni ningún puerto adicional.

---

## 4. Configurar claves y `.env` (paso 2 del agente)

En Rune lo recomendado es **Ajustes › Bots › Voice Calls**, que escribe `.env` en la carpeta de datos del plugin y aplica las claves en el proceso. A mano, edita `.env` en la carpeta de datos del plugin (no subas `.env` nunca; usa `bots/call/.env.example` como plantilla):

- Windows: `%APPDATA%\rune-opencode\plugin-data\bots\.env`
- Linux: `${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots/.env`

Cuando existe ese `.env` de la carpeta de datos, `bots/call/.env` se ignora; en una instalación de paquete `bots/call/` se reemplaza en cada actualización. Usa `bots/call/.env` solo cuando `server.mjs` se ejecuta standalone sin `RUNE_CALL_DATA_DIR` (ver las notas standalone en `README.md`).

1. Pregunta al usuario qué proveedor(es) quiere usar y rellena **solo** las claves relevantes, en Ajustes o en el `.env` de la carpeta de datos:

### Opción A: OpenAI Realtime / GPT-Live (recomendada por ser la más simple)
```env
OPENAI_API_KEY=sk-...
```
No hace falta ID de agente ni nada más.

### Opción B: Grok / xAI Voice
```env
XAI_API_KEY=xai-...
```
No hace falta nada más.

### Opción C: ElevenLabs Agents
```env
ELEVENLABS_API_KEY=xi-...
ELEVENLABS_AGENT_ID=agent_...
```
`ELEVENLABS_API_KEY` y `ELEVENLABS_AGENT_ID` van juntas; si falta una, ElevenLabs queda desactivado.

Después, en el **panel de ElevenLabs** de ese agente:
1. Añade una herramienta llamada **`think_with_opencode`** de tipo **Client Tool** (no webhook ni herramienta de servidor).
2. Parámetros: **`question`** — obligatorio, `string`; **`context`** — opcional, `string`.
3. Deja activado **wait for response** (`true`) para que el agente diga en voz alta el resultado de la herramienta.
4. Guarda. `public/elevenlabs-provider.mjs` registra la entrada `clientTools` correspondiente al iniciar la sesión WebRTC, así que la página la responde en local con `POST /api/elevenlabs/think/:sid`.

### Opción D: Fish Audio
1. En [fish.audio](https://fish.audio) › **Voice Agents**, crea o abre un agente y pulsa **Publish** (si no está publicado, las llamadas fallan con HTTP `409`).
2. Copia el **Agent ID** (está en la URL del agente o en su pestaña **Deploy**) y crea una **API Key** en **API Keys**.
3. Define en el `.env` de la carpeta de datos del plugin (standalone: `bots/call/.env`):
   ```env
   FISH_API_KEY=...
   FISH_AGENT_ID=...
   ```
4. Añade `think_with_opencode` al agente en el panel de Fish como **Client Tool**:
   - Parámetros: **`question`** — obligatorio, `string`; **`context`** — opcional, `string`.
   - Vuelve a publicar el agente para que la herramienta viaje con él.
   - Al llamar, `public/callclient.mjs` recibe el evento `client_tool.call` por LiveKit, lo ejecuta en local (`POST /api/fish/think/:sid`) y responde con un mensaje `client_tool.result`. Sin webhook y sin túnel.

### Claves opcionales (raramente necesarias)
| Variable | Valor por defecto | Para qué sirve |
| --- | --- | --- |
| `PORT` | `8787` | Puerto de la página de llamada y la API (solo loopback) |
| `OPENCODE_CLI` | exe integrada en Windows; `opencode` en el PATH en Linux/macOS | Binario de la CLI de OpenCode |
| `OPENCODE_SERVE_PORT` | `4578` | `opencode serve` privado que responde a `think_with_opencode` |
| `FISH_API_BASE` / `OPENAI_API_BASE` / `ELEVENLABS_API_BASE` / `XAI_API_BASE` | los del proveedor | Apuntar un proveedor a un proxy o a un servidor de pruebas |

### Ejecutar `agents.mjs` y `elevenlabs-agent.mjs` a mano

Estos scripts leen la carpeta de datos del plugin solo si `RUNE_CALL_DATA_DIR` está definida para ese comando; sin ella leen `bots/call/.env` (standalone):

Windows PowerShell:
```powershell
$env:RUNE_CALL_DATA_DIR = "$env:APPDATA\rune-opencode\plugin-data\bots"
node bots/call/agents.mjs use Nyx
node bots/call/elevenlabs-agent.mjs update <agent_id> https://your-tunnel.example
```

Linux:
```sh
RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/agents.mjs use Nyx
RUNE_CALL_DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots" node bots/call/elevenlabs-agent.mjs update <agent_id> https://your-tunnel.example
```

---

## 5. Verificar y probar (paso 3 del agente)

1. Ejecuta los tests unitarios (no necesitan claves de API):
   ```powershell
   node --test bots/call/test/*.test.mjs
   ```
2. Arranca el servidor independiente para comprobar la configuración:
   ```powershell
   node bots/call/server.mjs
   ```
3. Revisa `http://127.0.0.1:8787/api/health` (el servidor está arriba) y `http://127.0.0.1:8787/api/providers` (qué proveedores tienen credenciales):
   - `/api/health` responde `{ok, think, ends, closes, ...}`; `think` indica si el lado local de OpenCode está listo.
   - `/api/providers` responde un booleano por proveedor.
   - `/api/check` responde siempre con HTTP `200` y `{"status": <estado del proveedor>, "ok": <bool>}`. Un `status` `200` significa que la clave de Fish funciona; `401`, que es inválida.
   - Comprobaciones por proveedor: `/api/test/fish`, `/api/test/openai`, `/api/test/grok` y `/api/test/elevenlabs` (todas `GET`, todas HTTP `200` con `{ok, detail}`).
4. Abre `http://127.0.0.1:8787/` en Chrome/Edge (o inicia una llamada dentro de OpenCode Rune desde **Ajustes › Bots**, el icono verde de teléfono o la paleta de comandos), permite el micrófono y prueba una llamada. Pregunta algo sobre el código y confirma que el bot responde con contexto real del proyecto: eso demuestra que la ruta local de `think_with_opencode` funciona.
   - **Importante:** si probaste de forma independiente con `node bots/call/server.mjs`, detenlo antes de lanzar llamadas desde OpenCode Rune para que el puerto `8787` no choque (`EADDRINUSE`).

---

## 6. Puertos y archivos de ejecución

| Elemento | Valor por defecto / ubicación | Notas |
| --- | --- | --- |
| Interfaz de llamada y API | `127.0.0.1:8787` (`PORT`) | Solo loopback; no lo expongas nunca a Internet. Es el único puerto de una configuración normal |
| `opencode serve` privado | `127.0.0.1:4578` (`OPENCODE_SERVE_PORT`) | Responde a `think_with_opencode`; contraseña aleatoria impresa al arrancar |
| Ajustes por bot | `plugin-data/bots/callsettings.json` en la carpeta de datos del plugin | Se gestionan desde la interfaz de llamada o Rune; standalone sin `RUNE_CALL_DATA_DIR`: `bots/call/callsettings.json` |

---

## 7. Solución de problemas

| Síntoma / código | Causa | Solución |
| --- | --- | --- |
| `/api/check` devuelve `status: 401` | Clave de API de Fish mala o ausente | Revisa el `.env` de la carpeta de datos del plugin o Ajustes › Voice Calls |
| `402` | La cuenta del proveedor se quedó sin créditos | Añade créditos (Fish pausa ASR/TTS 10 min tras un `402`) |
| `409` al llamar con Fish | El agente de Fish no está publicado | En Fish › Voice Agents pulsa **Publish** |
| `429` | Límite de líneas simultáneas o de peticiones | Espera y reintenta |
| `403 forbidden` en un `POST` | La petición va sin la cabecera `x-rune-call: 1` | Envía esa cabecera (la interfaz web ya lo hace; solo afecta a pruebas manuales) |
| `403` en cualquier petición | El `Host` no es `127.0.0.1` ni `localhost` | Usa `http://127.0.0.1:8787/`, no una IP de la LAN |
| `EADDRINUSE` en `8787` | Sigue corriendo un `server.mjs` independiente | Detén el proceso Node suelto antes de llamar desde Rune |
| El micrófono no funciona en el panel de Rune | El navegador embebido bloqueó `getUserMedia` | Usa el navegador del sistema (Chrome/Edge) |
| No se encuentra la CLI de `opencode` | Instalación en una ruta distinta | Define `OPENCODE_CLI` en el `.env` de la carpeta de datos del plugin (standalone: `bots/call/.env`) |
| El bot nunca usa `think_with_opencode` (ElevenLabs) | Falta la herramienta en el panel o se añadió como webhook | Vuelve a añadirla como **Client Tool** con `question` obligatorio y `context` opcional, wait for response = true |
| El bot nunca usa `think_with_opencode` (Fish Agent) | Falta la herramienta, no está publicada o se añadió como webhook | Añádela como **Client Tool** (`question` obligatorio, `context` opcional) y vuelve a **Publish** el agente |
| La herramienta se ejecuta pero responde "I could not do that right now" | El servidor local no es accesible desde la página o falta la CLI de OpenCode | Revisa `/api/health` (`think`), `OPENCODE_CLI` y la consola del servidor |
