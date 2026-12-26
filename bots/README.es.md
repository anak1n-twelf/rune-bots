<div align="center">

# Bots para OpenCode Desktop

**Compañeros persistentes para OpenCode Desktop: cara, un chat continuo, memoria que no estorba, rutinas que corren mientras no miras y avatares animados.**

[![Release](https://img.shields.io/github/v/release/anak1n-twelf/rune-bots?label=release)](https://github.com/anak1n-twelf/rune-bots/releases/latest)
[![CI](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml/badge.svg)](https://github.com/anak1n-twelf/rune-bots/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/OpenCode%20Desktop-contract%201.22-6f42c1)](https://opencode.ai/docs/build/plugins/gui/)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux-2ea44f)](#compatibilidad)

[Inicio rápido](#inicio-rápido) · [Tour de funciones](#tour-de-funciones) · [Instalación](#instalación) · [Uso de los bots](#uso-de-los-bots) · [Cómo funciona la memoria](#cómo-funciona-la-memoria) · [Privacidad](#privacidad) · [Desarrollo](#desarrollo) · [English](README.md)

</div>

![Bots para OpenCode Desktop](docs/images/hero.jpg)

Bots convierte agentes de OpenCode en compañeros persistentes. Cada bot sigue siendo un agente de OpenCode, con su
sesión, sus skills y sus permisos; el plugin le da nombre, avatar animado, un chat continuo, un sitio en el sidebar,
memoria y rutinas programadas.

- **Sin segundo runtime.** Los bots son agentes, los chats son sesiones, las rutinas son Automations de OpenCode.
- **Sin segundo panel.** El chat vive en la vista principal; el panel es Settings nativo.
- **Memoria silenciosa.** El bot aprende de ti sin anunciarlo. La vista de chat de OpenCode Desktop no dibuja la marca
  HTML oculta; el transcript sí la contiene. Ver [Privacidad](#privacidad).

## Inicio rápido

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

Recarga en **Settings › Extensions › Plugins**, o reinicia OpenCode Desktop. Después abre **Settings › Bots**, crea un
bot o adopta un agente existente; marca el bot principal en la pestaña **Team** de su panel.

## Tour de funciones

### Una cara en el sidebar

![La sección Bots](docs/images/sidebar.png)

![La cabecera del chat del bot](docs/images/header.png)

La sección **Bots** está en el sidebar izquierdo, encima de las sesiones recientes, y necesita el layout **Side tabs**.
Cada avatar es un bot: haz clic para abrir su chat; un segundo clic en menos de 0,4 s, o el botón **Panel** de la franja
del composer, abre sus ajustes. Con muchos bots hay cuatro layouts: **Despiertos y dormidos** (por defecto),
**Cuadrícula**, **La manada** y **Equipos**; se eligen en **Settings › Bots › Sidebar**, con vista previa en vivo. Los
bots fijados se ven siempre a tamaño completo en cualquier layout. Un chevrón (o la última celda de la cuadrícula) abre
**Todos los bots**, una lista con búsqueda que también está en la paleta de comandos como *Cambiar de bot*. Los mismos
avatares se usan en todas partes, así que un bot se reconoce de un vistazo.

### En el composer

Cuando el chat activo es de un bot, encima del composer aparece una franja compacta con su avatar, nombre y estado en
vivo, con botones **Panel** y **Llamar**, y su fila de sesión lleva una insignia con el nombre corto. Desactívala en
**Settings › Bots › Composer** con **Mostrar la barra del bot encima del composer**. El menú **+** añade **Hablar con
un bot…** (el selector de flota) y **Llamar a un bot**, y escribir `@bot:` en cualquier composer lista tus bots para
mencionarlos por nombre.

### Ajustes que encajan con la app

![Panel de ajustes del bot](docs/images/profile.png)

El panel es una página nativa de Settings, no un overlay propio, con seis pestañas: **Profile**, **Behavior**,
**Memory**, **Routines**, **Team** y **Chat**. Cambia el nombre, avatar, material y color, edita las instrucciones,
elige el modelo, elige **Build** o **Plan**, ajusta el permiso (`Ask`, `Read-only`, `Full`), elige qué skills puede usar
el bot y activa el bot principal en **Team**. Al guardar se escribe el fichero del agente, así que OpenCode lo recarga.

![Settings › Bots](docs/images/settings.png)

### Memoria que desaparece

Un bot recuerda lo que le cuentas sobre ti —tu nombre, tu idioma, las herramientas que te gustan— escribiendo un
comentario HTML oculto al final de su respuesta:

```
<!-- remember color: green -->
```

La vista de chat de OpenCode Desktop no dibuja los comentarios HTML, así que la marca queda oculta ahí. Las
exportaciones, otros clientes y el transcript en bruto sí la contienen. Reutilizar un tema (`color`, `language`,
`editor`) sustituye el hecho anterior y archiva la redacción que reemplazó. Las memorias viven como Markdown plano en
la carpeta del bot, y solo tus mensajes enseñan: las respuestas a otro bot (`[Message from bot …]`) y los turnos de
rutina (`[Routine: …]`) se ignoran.

### Rutinas que corren sin ti

![Rutinas](docs/images/routines.png)

Las rutinas son Automations de OpenCode creadas desde el panel: **daily**, **weekdays**, **weekly**, **every N hours**,
**once** o una expresión **cron**. Cada una envía un prompt al bot según el horario, con un botón **Run now** para
probarla, o bien en el chat del bot o bien en un subagente (las nuevas van por defecto al subagente). El prompt
guardado lleva una marca `[Routine: …]` oculta para que un turno de rutina nunca enseñe memoria, y editar una rutina
no apila la marca.

![Una rutina ejecutada en el chat](docs/images/routines-run.png)

### Un contexto que cabe

El chat sigue siendo continuo, pero el prompt no tiene que cargar con todo. Los ajustes del bot muestran **Context**
como tokens usados / límite y un porcentaje en cuanto una respuesta informa de uso; antes de eso el tamaño es
desconocido.

- **Compact now** pide a OpenCode que resuma la parte antigua del chat. El bot también lo hace solo cuando la sesión
  llega al umbral —el menor entre un tope fijo de 200k tokens (ajustable) y la mitad de la ventana del modelo—, o
  antes tras 50 minutos inactivo con 100k tokens o más, antes de que caduque la caché del prompt.
- **Routines** pueden correr en **este chat** o en **un subagente**. Un subagente mantiene la ejecución fuera de la
  transcripción. Las rutinas nuevas empiezan ahí; una rutina creada antes de esta opción sigue corriendo en el chat.
- **Open work** es una lista corta que viaja con el bot: está en el prompt, en `topics/open-work.md`, y sobrevive a
  una conversación nueva. Añade, marca y borra tareas en los ajustes del bot.
- **Handoff**: empezar una conversación nueva escribe `topics/handoff.md` con lo que el bot estaba haciendo, lo que
  cambió y lo que viene después. El chat nuevo recibe un puntero a ese fichero en lugar de una copia de la
  transcripción vieja, y la memoria nunca se borra. Ver [`docs/context.es.md`](docs/context.es.md).

### Veintitrés avatares, seis estados cada uno

![Avatares](docs/images/avatars.png)

Los avatares son **Open Bot Avatar v0.5.2** (MIT) renderizado de forma nativa: gato, fantasma, libro, cerebro, cohete,
estrella, nube, escudo, conejo, cámara, paleta, sombrero de bruja, mando, mancuerna, taza, bombilla, chat, brote,
regadera, toro, huevo, lupa y pincel. Cada uno tiene estados idle, pensando, trabajando, esperando, bloqueado y
terminado, con materiales solid, glass, metal, flat y fuzzy; la animación se pausa cuando la ventana pierde el foco.



**Bloub** (MIT, de Jérémy Perret y MeowSora) es la segunda familia: 14 formas con selector de expresión, en **Flat** o **Plush**. Plush añade seis personajes: Nexo, Vita, Cloe, Malu, Yoshi y Fred. Cambiar el estilo conserva la forma, la expresión y el color; un personaje pasado a Flat se convierte en la forma de la que está hecho.

![Avatares Bloub, planos y de peluche](docs/images/bloub.png)

### Llamadas de voz en tiempo real

Los bots pueden mantener llamadas de voz en tiempo real mediante **Fish Audio**, **OpenAI** (Realtime y GPT-Live),
**ElevenLabs Agents** o **Grok / xAI**, con delegación opcional (`think_with_opencode`) a la sesión real del bot en
OpenCode (herramientas, skills y memoria). Inicia una llamada desde el icono verde de teléfono, la paleta de comandos
o pidiéndoselo al bot (`bots_call`).

- **Dónde se abren las llamadas:** Settings › Bots › Calls › **Open calls in**: una **Ventana** del tamaño de un
  teléfono (por defecto, siempre encima, centrada sobre OpenCode Desktop; se puede arrastrar), el **Panel del bot** o
  el **Navegador del sistema**. **Phone frame** dibuja un iPhone 14 Pro, Pixel 6 Pro, Galaxy S8 o iPhone 8 alrededor
  de la ventana, con [Devices.css](https://github.com/picturepan2/devices.css) (MIT).

- **Guía de configuración para agentes de OpenCode y usuarios:** [`call/AGENT_SETUP_GUIDE.es.md`](call/AGENT_SETUP_GUIDE.es.md) ([English](call/AGENT_SETUP_GUIDE.md))
- **Guía paso a paso para Fish Audio:** [`call/GUIA.md`](call/GUIA.md) ([English](call/GUIDE.md)) · **Notas standalone:** [`call/README.md`](call/README.md)
- **Sin túnel para ningún proveedor:** los cuatro ejecutan `think_with_opencode` como **Client Tool** dentro de la
  página, por el canal en tiempo real de la llamada. El proveedor pide la respuesta a la página, la página llama al
  servidor local, y una llamada solo necesita la clave del proveedor: ni URL pública ni puerto expuesto.
- **Requisito para llamadas de voz:** Node.js 20+ (se recomienda 22+ para descubrimiento de bots con `node:sqlite`).

## Instalación

**Requisitos**

- **Windows o Linux.** El plugin escribe sus ficheros con PowerShell en Windows y `sh` POSIX en Linux. Arch es la
  distribución Linux de referencia probada; no se bloquean otras distribuciones.
- **OpenCode Desktop con el contrato de plugins GUI 1.22.**
- **Settings › Preferences › Interface layout › Side tabs.** Sin Side tabs la sección Bots no se dibuja.
- Para rutinas: las **Automations** experimentales de OpenCode activadas (`"automations": true`). Sin ellas, crear o
  editar rutinas falla.

**Instalar**

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

Con `#main`, OpenCode Desktop comprueba actualizaciones al arrancar y cada 24 horas, instala la nueva versión y recarga
el plugin; si la nueva no carga, la anterior sigue funcionando. Sin `#main` (`github:anak1n-twelf/rune-bots`) se queda
la versión instalada hasta que ejecutes `opencode plugin update`.

Desinstalar:

```sh
opencode plugin remove github:anak1n-twelf/rune-bots#main
```

**Instalación manual:** clona el repositorio dentro de `~/.config/opencode/plugins/` (en Windows
`%USERPROFILE%\.config\opencode\plugins\`), o añade una ruta local a `"plugins"` en
`~/.config/opencode/opencode.jsonc`. No copies el plugin en la carpeta de instalación de la app; el actualizador la
reemplazará.

Al primer arranque, OpenCode Desktop pide permiso para las capabilities que declara `plugin.toml`. Para desactivar el
plugin sin desinstalarlo, usa **Settings › Extensions › Plugins** (el interruptor apaga solo la UI de escritorio;
**Reload** lo recarga tras un fallo), o antepon `-` al id del plugin (`-ID`) en `"plugins"`.

Abre **Settings › Bots** para añadir tu primer bot, o adopta un agente existente. Elige un **bot principal**: solo él
puede leer y cambiar a los demás con las tools `bots_*`.

## Instalar con un agente

Copia este prompt en OpenCode (o en cualquier agente con acceso a shell). GitHub añade un botón de copiar al bloque.

```text
Instala el plugin Bots para OpenCode Desktop en esta máquina.

Ejecuta: opencode plugin add github:anak1n-twelf/rune-bots#main

No toques ningún otro plugin. No toques ~/.config/opencode (ahí viven la memoria de los bots, los agentes y los chats).
No arranques, reinicies ni reconfigures OpenCode.

Cuando termine, dime que recargue en Settings > Extensions > Plugins (o que reinicie OpenCode Desktop).
Si algo falla, para y muéstrame el error.
```

El agente necesita acceso a red; no necesita admin. No toca tus bots, chats ni memoria.

## Actualización

Con la instalación con `#main`, las actualizaciones son automáticas: OpenCode Desktop comprueba al arrancar y cada 24
horas, instala la nueva versión y recarga el plugin; si la nueva no carga, la anterior sigue funcionando. Para recargar
a mano usa **Settings › Extensions › Plugins**, o reinicia OpenCode Desktop.

Sin `#main`, ejecuta:

```sh
opencode plugin update
```

La memoria y los agentes de los bots viven en `%USERPROFILE%\.config\opencode` en Windows o en
`$XDG_CONFIG_HOME/opencode` (por defecto `$HOME/.config/opencode`) en Linux, fuera de la carpeta del plugin. Las claves
de los proveedores de llamada viven en la carpeta de datos del plugin, también fuera de la carpeta del plugin, así que
ambas sobreviven a las actualizaciones. Desde un checkout: `git pull` y recarga.

## Uso de los bots

- **Haz clic en un bot** para abrir su chat. Mantiene una sesión continua, mientras OpenCode mantenga esa sesión. Un
  segundo clic en menos de 0,4 s, o el botón **Panel** de la franja del composer, abre el panel de ajustes.
- **El panel** tiene seis pestañas: nombre, avatar, instrucciones, modelo, permiso y skills en **Profile** y
  **Behavior**; memoria en **Memory**; rutinas en **Routines**; el interruptor de bot principal en **Team**; open work
  y las acciones de la conversación en **Chat**.
- **El bot principal** puede listar, leer, actualizar y crear bots. Un bot puede usar `bots_ask` para escribir a otro
  bot; la respuesta vuelve en el mismo turno o llega más tarde al chat. Las respuestas llevan `[Reply from bot …]` y
  no pueden conceder permisos.
- **Adopta un agente** para convertir un agente existente de OpenCode en bot. El agente original conserva su ID y su
  fichero y se marca como de solo lectura en el panel; el bot mantiene su propio chat y memoria.
- **Context** en los ajustes del bot muestra cómo de lleno está el chat; **Compact now** lo resume a petición y el bot
  lo hace solo al llegar al umbral y cuando está inactivo.
- **New conversation** escribe antes un handoff, para que el chat nuevo abra con la tarea, los cambios y el siguiente
  paso en lugar de una página vacía.
- **Settings › Bots** contiene la lista de bots, **Create bot**, la carpeta de bots, la URL y el token del companion
  remoto, la apariencia del sidebar (layout, tamaño, ojos que siguen el puntero, material por defecto), el interruptor
  **Composer**, la galería de avatares y los ajustes de llamadas. El interruptor de bot principal está en el panel del
  propio bot, pestaña **Team**.
- **En el composer de un bot** la franja superior abre su **Panel** o inicia una **Llamada**; el menú **+** permite
  cambiar a otro bot o llamar a uno, y `@bot:` menciona a cualquier bot por nombre desde cualquier composer.

## Cómo funciona la memoria

| Pieza | Dónde |
| --- | --- |
| Índice de memoria | `~/.config/opencode/bots/<agent>/MEMORY.md` |
| Un fichero por tema | `~/.config/opencode/bots/<agent>/topics/<topic>.md` |
| Open work | `~/.config/opencode/bots/<agent>/topics/open-work.md` |
| Handoff al siguiente chat | `~/.config/opencode/bots/<agent>/topics/handoff.md` |
| Redacción reemplazada | `~/.config/opencode/bots/<agent>/archive.md` |
| Agente y prompt | `~/.config/opencode/agents/<agent>.md` |

- Un hecho con la misma clave de tema sustituye al anterior; la línea vieja va a `archive.md`.
- El prompt lleva un presupuesto de 4 KB: los hechos esenciales más nuevos van en línea, el resto son punteros que el
  bot puede leer.
- Las memorias manuales están fijadas: la nota de otro bot no puede sustituir ni borrar lo que escribiste.
- Open work y el handoff están limitados a 20 tareas y 4 KB. Son Markdown plano, así que el chat siguiente los lee en
  lugar de toda la transcripción.
- Un filtro de patrones best-effort omite una línea de memoria nueva que parezca contraseña, token, clave, PIN o número
  de tarjeta; no es una garantía. Ver [PRIVACY.md](PRIVACY.md).
- Solo enseñan los mensajes del usuario. La revisión lee los 100 mensajes más nuevos, así que un turno largo no pierde
  el mensaje que lo inició.

## Compatibilidad

- **Solo JavaScript.** OpenCode Desktop usa JavaScript (Psychoscript, CommonJS) para los plugins GUI. La carpeta trae
  `init.js` y sus módulos `.js`. El árbol `.luau` se retiró el 2026-12-08 (decisión: solo cuentan las builds nuevas).
  `plugin.toml` no lleva clave `entry`; el host carga `init.js`.
- Contrato `1.22`. Las APIs nuevas siguen tras guardas `typeof`/`ctx.contract`, con los fallbacks para hosts antiguos
  que ya existían (slot del sidebar, sesión enrutada, panel).
- **El árbol JavaScript es el único.** Locales, iconos y stores son comunes.
- **Windows y Linux.** El agente y la memoria se escriben como el usuario que lanzó OpenCode Desktop, con PowerShell en
  Windows y `sh` POSIX en Linux. La plataforma que informa el servicio App se fija al arrancar, con una sonda de
  PowerShell como respaldo en los hosts que no la exponen. Arch es la distribución Linux de referencia probada; no se
  bloquean otras distribuciones. Ver [SECURITY.md](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md). El
  manifiesto declara ambas plataformas.
- En hosts sin las APIs nuevas, hacer clic en un bot puede abrir sus ajustes en vez de su chat, y las tools entre bots
  pueden no estar.
- Las rutinas dependen de la API experimental de Automations de OpenCode.

## Privacidad

La memoria es Markdown plano bajo `~/.config/opencode/bots/<agent>/`. Los comentarios HTML ocultos quedan en el
transcript de la sesión y se reenvían al proveedor del modelo en turnos posteriores, junto con la memoria incluida en
el prompt. Las rutinas envían ese prompt según el horario. Las llamadas de voz envían el audio del micrófono al
proveedor de voz elegido, guardan el transcript de la llamada en la carpeta del bot y mantienen las claves en la
carpeta de datos del plugin. El modo remoto escribe los ficheros de los bots en el servidor que configures. Detalle
completo: [PRIVACY.md](PRIVACY.md).

## Desarrollo

| Ruta | Qué es |
| --- | --- |
| `plugin.toml` | Manifiesto: id `bots`, contrato `1.22`, Windows y Linux, stores `bots` y `prefs`; sin clave `entry` |
| `init.js` | Mitad ventana: store, adopción, chat, slot/menú/menciones del composer, dueño de sesión, rutinas, revisión de memoria, tools `bots_*` |
| `model.js` | Modelo puro: registro de bot, prompts, ficheros de memoria, open work, handoff, secretos, avatares |
| `agentfile.js` | Escritor del fichero del agente y de la carpeta de memoria (PowerShell en Windows, `sh` POSIX en Linux) |
| `panel.js` | Panel de ajustes: behavior, memoria, equipo, rutinas, open work |
| `view.js` | Sección del sidebar y página Settings › Bots |
| `team.js` | Tools entre bots y registro de actividad |
| `chat.js` | Envoltorios finos sobre la API HTTP de OpenCode |
| `routines.js` | Tipos de horario, etiquetas y dónde corre una rutina |
| `utf8.js` | Solo JavaScript: longitudes en bytes, cortes UTF-8 y base64 (Psychoscript no tiene `Buffer`) |
| `locales/` | Cadenas en inglés y español; añade cada clave nueva a ambos ficheros |
| `docs/images/` | Las ilustraciones de este README |

El plugin no tiene paso de build. Edita el JavaScript, reinicia OpenCode Desktop (o recarga el plugin en **Settings ›
Extensions › Plugins**) y pruébalo. Para un cambio que afecte a la carga, ejecuta el checker aislado desde la raíz del
repositorio, o primero las comprobaciones rápidas:

```powershell
node dev/verify.mjs
pnpm test
powershell -ExecutionPolicy Bypass -File dev/check.ps1 -Only bots -Root "$env:TEMP\rune-bots-check"
```

En cualquier shell POSIX, `sh dev/check.sh` ejecuta los tests de plataforma sin dependencias y revisa el árbol de
código y el manifiesto sin lanzar OpenCode Desktop. Pasa una carpeta de plugin como primer argumento para revisar otro
checkout. El CI ejecuta `dev/verify.mjs` y los tests unitarios.

## Estructura del repositorio

| Ruta | Qué es |
| --- | --- |
| `bots/` | El plugin: `plugin.toml`, módulos JS, locales, rigs de avatares, capturas, README (EN/ES), PRIVACY, CHANGELOG |
| `bots/init.js` · `bots/model.js` · `bots/agentfile.js` · `bots/panel.js` · `bots/view.js` | Mitad ventana, modelo puro, escritor de ficheros, panel de ajustes, sidebar y Settings › Bots |
| `bots/team.js` · `bots/chat.js` · `bots/routines.js` | Tools entre bots, envoltorios HTTP de OpenCode, rutinas |
| `bots/call/` | Llamadas de voz opcionales en tiempo real: servidor local, proveedores y página de llamada |
| `bots/remote-server/` | Servidor companion remoto opcional y sus tests |
| `bots/docs/` | Notas de contexto y las capturas de este README |
| `dev/update.ps1` | Descarga la última release, hace copia y sustituye el plugin instalado |
| `dev/verify.mjs` · `dev/check.sh` · `dev/check.ps1` | Comprobación del paquete, checks POSIX y checker aislado del host |
| `plugin.schema.json` | Schema de `plugin.toml` (ayuda del editor) |
| `.github/` | Plantillas de issue y PR, workflow de tests |

## Docs del proyecto

- [Privacidad](PRIVACY.md) — dónde vive la memoria, qué llega al proveedor del modelo, rutinas, llamadas de voz y modo remoto.
- [Seguridad](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md) — escritura de ficheros y cómo reportar una vulnerabilidad.
- [Contribuir](https://github.com/anak1n-twelf/rune-bots/blob/main/CONTRIBUTING.md) — licencia de las contribuciones, locales y plan de pruebas.
- [Changelog](CHANGELOG.md) — historial de versiones, de más nuevo a más viejo.

## Contribuir

Issues y pull requests son bienvenidos. Ver
[CONTRIBUTING.md](https://github.com/anak1n-twelf/rune-bots/blob/main/CONTRIBUTING.md).

## Licencia y atribución

MIT. Ver [`LICENSE`](LICENSE). El trabajo de terceros y los textos de licencia están en
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md):

- Prompts base en `base_prompts.js`: **OpenCode** (MIT).
- Avatares, rigs y los ports de movimiento/frames: **Open Bot Avatar v0.5.2** de Dominik Scholz (MIT); ver
  `assets/avatars/LICENSE` y `assets/avatars/NOTICE.md`.
