<div align="center">

# Bots para OpenCode Desktop

**Compañeros persistentes para OpenCode Desktop (antes OpenCode Rune): cara, un chat continuo, memoria invisible, rutinas y avatares animados.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![OpenCode Desktop](https://img.shields.io/badge/OpenCode%20Desktop-contract%201.22%2B-6f42c1)](#instalación)
[![Platform](https://img.shields.io/badge/platform-Windows%2FLinux%2FmacOS-2ea44f)](#compatibilidad)

[English](README.md) · [Instalación](#instalación) · [Memoria](#cómo-funciona-la-memoria) · [Privacidad](#privacidad)

</div>

![Rune Bots](docs/images/hero.jpg)

Bots convierte agentes de OpenCode en compañeros persistentes. Cada bot sigue siendo un agente de OpenCode, con su
sesión, sus skills y sus permisos; el plugin le da nombre, avatar animado, un chat continuo, un sitio en el sidebar,
memoria y rutinas programadas.

## Qué incluye

- **Un chat continuo por bot**, conservado mientras OpenCode mantenga la sesión, y abierto desde el sidebar.
- **Memoria invisible:** el bot aprende de ti y escribe un comentario HTML que el chat nunca muestra.
- **Panel nativo** con siete pestañas: perfil, comportamiento, conexiones, memoria, rutinas, equipo y chat.
- **Rutinas** como Automations de OpenCode, con *Run now* y una marca oculta que impide que sus turnos enseñen memoria.
- **23 avatares animados** con seis estados y siete materiales, y la familia **Bloub** en Plano, Peluche, Pegatina y Matriz.
- **Quién te necesita, de un vistazo:** los bots que esperan una respuesta o un permiso salen en una lista, con el motivo,
  y cada mensaje nuevo se ve en un globo sobre su bot. El título de la sección abre **Todos los bots**, una lista con
  búsqueda.
- **Conexiones:** 60 servicios (Gmail, Calendar, Slack, Notion, GitHub, Figma...) con un nivel de acceso por bot.
- **Documentos y skills propias** de cada bot, y **plantillas** `.bot.json` para compartirlo sin memoria ni secretos.
- **Llamadas de voz** con Fish Audio, OpenAI, ElevenLabs o Grok.
- **Un bot principal** que puede leer y cambiar a los demás con las tools `bots_*`; los bots pueden hablar entre ellos
  con `bots_ask`.
- **En el composer:** si el chat activo es de un bot, encima del campo aparece una franja compacta con su avatar, nombre
  y estado, botones **Panel** y **Llamar**, y su sesión lleva una insignia con el nombre corto. Desactívala en
  **Settings › Bots › Barra lateral** con **Mostrar la barra del bot encima del composer**. El menú **+** añade
  **Hablar con un bot…** (el selector de flota) y **Llamar a un bot**, y `@bot:` en cualquier composer lista tus bots
  para mencionarlos.

<img width="325" src="docs/images/sidebar.gif" alt="La sección Bots: uno te necesita, cuatro tienen mensajes nuevos y siete duermen">

![Ocho de los doce diseños del sidebar](docs/images/layouts.png)

En **Settings › Bots › Barra lateral › Diseño de la barra lateral** hay doce diseños, cada uno para algo distinto:

| Diseño | Para qué sirve |
| --- | --- |
| Lista de chats | Seguir conversaciones: cada bot con su último mensaje y la hora |
| Lista compacta | Ver el máximo de bots con su nombre |
| Por estado | Saber quién trabaja y el resto |
| Despiertos y dormidos | Los activos en grande, y el que te escriba; el resto duerme debajo |
| Montoncito | Lo mismo, con los demás en una pila que se abre como lista compacta |
| Cuadrícula | Encontrar un bot por su sitio |
| Titulares y banquillo | Tu bot principal más grande en el centro y los fijados a su lado; nadie cambia de sitio |
| Últimos chats | Tu bot principal más grande, junto a los últimos con los que hablaste |
| Equipos | Cada líder con su equipo |
| Protagonista | Un bot primero, en su recuadro: el del chat abierto o el que trabaja |
| Órbita | Los demás en un anillo alrededor del principal |
| Dock | Una sola fila, el que menos ocupa |

Los nueve diseños de caras tienen el interruptor **Nombres de los bots**, y cada uno recuerda su elección. En todos,
los bots que te necesitan salen en una lista encima de los fijados, o debajo si lo prefieres, con un «!», y cada mensaje nuevo se ve sobre su bot;
**Mensajes nuevos** lo cambia por un icono o lo oculta.

![Ajustes de la barra lateral, con vista previa](docs/images/settings.png)

La misma pestaña permite rellenar los sitios grandes con los últimos bots usados, elegir el lugar y el tamaño de los
que te necesitan, el tamaño de los bots y si sus ojos siguen el puntero.

## Ejemplos

| Bot | Instrucciones | Rutina | Conexiones |
| --- | --- | --- | --- |
| 🐱 **Nova**, bot principal | *Dirige al equipo: reparte el trabajo, pregunta al bot adecuado y dame una respuesta corta. Di siempre qué falta por mi parte.* | Laborables a las 09:00: *¿Qué me necesita hoy?* | Google Calendar, solo leer |
| 📖 **Sage**, investigación | *Busca fuentes primarias, ábrelas y pon el enlace junto a cada afirmación. Avisa si no estás seguro.* | Lunes a las 09:00: *¿Qué cambió en las librerías que usamos?* | Ninguna |
| 🔎 **Scout**, errores | *Primero reproduce, luego explica la causa en dos frases. No toques el código hasta que lo diga.* | Cada 4 horas: *¿Hay algún issue nuevo que deba mirar?* | GitHub, solo leer |
| 🖌️ **Quill**, documentación | *Escribe como la documentación que ya existe. Frases cortas, un ejemplo por idea.* | Ninguna | Notion, preguntar antes de cambiar |

- *«Desde ahora respóndeme en español y nunca despliegues un viernes.»* Lo recuerda en todos los chats siguientes.
- *«Pregúntale a Scout si sigue el error del login.»* Los bots se escriben con `bots_ask` y la respuesta vuelve al tuyo.
- *«Crea un bot que revise nuestros pull requests.»* Lo crea el bot principal, que no puede dar acceso completo a otro.
- *«Llámame.»* El bot abre una llamada de voz con `bots_call`.

## Instalación

**Requisitos**

- **Windows, Linux o macOS.** El plugin escribe sus archivos con PowerShell en Windows y con `sh` POSIX en Linux y macOS. Arch es la
  distribución Linux de referencia probada; no se bloquean otras distribuciones.
- **OpenCode Rune 1.22 o posterior.**
- **Settings › Preferences › Interface layout › Side tabs.** Sin Side tabs no se dibuja la sección Bots.
- Para rutinas: la opción experimental **Automations** de OpenCode activada (`"automations": true`). Sin ella, crear
  o editar rutinas falla.
- Para llamadas de voz: Node.js 20 o posterior en el PATH (22+ recomendado para el descubrimiento de bots con
  `node:sqlite`).

**Instalar**

```sh
opencode plugin add github:anak1n-twelf/rune-bots#main
```

Con `#main`, OpenCode Desktop busca actualizaciones al arrancar y cada 24 horas, las instala y recarga el plugin. En
el primer arranque, confirma Bots cuando OpenCode Desktop pida sus permisos. El paquete incluye el plugin de interfaz
y el runtime de llamadas de voz en `call/`; no copia nada en `~/.config/opencode`. Abre **Settings › Bots** para
crear tu primer bot o adoptar un agente existente y elige un **bot principal**: solo él puede leer y cambiar a los
demás con las tools `bots_*`.

El plugin guarda los archivos que crea el usuario fuera del paquete, en la carpeta de datos del plugin de Rune
(`App:PluginDataDir()`): `%APPDATA%\rune-opencode\plugin-data\bots` en Windows o
`${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode/plugin-data/bots` en Linux. Esa carpeta contiene `.env`
(claves de llamadas), `callsettings.json`, `projects.json` y `jobs.json`. La memoria y los agentes siguen en
`~/.config/opencode`.

![Panel de ajustes](docs/images/profile.png)

**Desactivar.** Añade `"-rune-bots"` a `"plugins"` en `opencode.jsonc` (el nombre del paquete es su id porque no
tiene parte de servidor; `"-bots"` no lo desactiva), o desactívalo en **Settings › Extensions › Plugins**.

**Desinstalar.** Ejecuta `opencode plugin remove github:anak1n-twelf/rune-bots#main`. La memoria y los agentes en
`~/.config/opencode`, los stores de Rune y los datos de llamadas en la carpeta de datos del plugin
(`plugin-data/bots`) no forman parte del paquete; bórralos tú si quieres eliminarlos.

Las herramientas de la Fridge para todos los chats están en `~/.config/opencode/plugins/rune-bots-fridge.js`. Bots lo quita con tu
último bot o al apagar el plugin. Si lo quitaste estando encendido, borra ese archivo.

Si usaste Conexiones, haz esto **antes** de quitar el plugin: desconecta todos los servicios en la pestaña
**Conexiones** de un bot, abre **Claves de app** en Google, Slack o GitHub y pulsa **Borrar claves guardadas**. Si el
plugin ya no está, borra `~/.config/opencode/plugins/rune-bots-connections.js` y la carpeta
`~/.config/opencode/rune-bots` (claves de app y registro para deshacer de Gmail), y las entradas
`bots-connection-google`, `bots-connection-slack` y `bots-connection-github` del llavero del sistema. Las sesiones las
guarda OpenCode; retíralas en tu cuenta de cada servicio.

**¿Vienes de un zip o de una copia manual?** Borra la antigua carpeta `bots` antes de instalar el paquete, pero
**copia primero sus datos de llamadas**. Las versiones anteriores guardaban `.env`, `callsettings.json`,
`projects.json` y `jobs.json` dentro de `plugins/bots/call`. Copia los que existan en `plugin-data/bots` sin
sobrescribir archivos que ya estén ahí, luego borra la carpeta antigua y después instala el paquete. Nunca abras,
imprimas ni pegues el contenido de `.env`. Una copia manual olvidada se carga en lugar del paquete: OpenCode Desktop
la muestra como `Installed` en el aviso de activación y ejecuta `plugins/bots`, sin error de ID duplicado. Si
`plugins/bots` es un junction, symlink o reparse point, para: es un checkout de desarrollo; actualízalo con git en
lugar de borrarlo. Solo borra una carpeta normal, después de que la copia haya funcionado.

Windows (PowerShell):

```powershell
$ErrorActionPreference = 'Stop'
$old = "$env:APPDATA\rune-opencode\plugins\bots"
$src = Join-Path $old 'call'
$dst = "$env:APPDATA\rune-opencode\plugin-data\bots"
if (Test-Path -LiteralPath $old) {
  if ((Get-Item -LiteralPath $old -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
    throw "$old is a junction or reparse point; update that checkout with git instead"
  }
  if (Test-Path -LiteralPath $src) {
    New-Item -ItemType Directory -Force $dst | Out-Null
    foreach ($f in '.env','callsettings.json','projects.json','jobs.json') {
      $from = Join-Path $src $f
      $to = Join-Path $dst $f
      if ((Test-Path -LiteralPath $from -PathType Leaf) -and -not (Test-Path -LiteralPath $to)) { Copy-Item -LiteralPath $from -Destination "$to.tmp" -Force; Move-Item -LiteralPath "$to.tmp" -Destination $to }
    }
  }
  Remove-Item -LiteralPath $old -Recurse -Force
}
```

Linux (POSIX `sh`):

```sh
data="${XDG_DATA_HOME:-$HOME/.local/share}/rune-opencode"
old="$data/plugins/bots"
if [ -d "$old" ] && [ ! -L "$old" ]; then
  ok=1
  if [ -d "$old/call" ]; then
    mkdir -p "$data/plugin-data/bots"
    for f in .env callsettings.json projects.json jobs.json; do
      if [ -f "$old/call/$f" ] && [ ! -e "$data/plugin-data/bots/$f" ]; then { cp -p "$old/call/$f" "$data/plugin-data/bots/$f.tmp" && mv -f "$data/plugin-data/bots/$f.tmp" "$data/plugin-data/bots/$f"; } || ok=0; fi
    done
  fi
  if [ "$ok" = 1 ]; then rm -rf "$old"; else echo "copy failed; kept $old" >&2; fi
elif [ -L "$old" ]; then
  echo "$old is a symlink; update that checkout with git instead" >&2
fi
```

Después instala con el comando de arriba.

**Instalación manual (zip).** Descarga `bots-*.zip` de la
[última release](https://github.com/anak1n-twelf/rune-bots/releases/latest) y extráelo en
`%APPDATA%\rune-opencode\plugins` para que quede `plugins\bots\plugin.toml`; o arranca Rune con `--plugin-dir`
apuntando a la carpeta que contiene `bots/`. Usa un solo método y no actives ni conserves a la vez una copia del zip
y el paquete. Reinicia Rune y habilita el plugin cuando lo pida. No copies el plugin en la carpeta de instalación de
la app; el actualizador la reemplazará.

## Instalar con un agente

Copia este prompt en OpenCode (o en cualquier agente con acceso a shell) en la máquina Windows. GitHub añade un botón
de copiar al bloque.

```text
Instala el plugin Bots para OpenCode Rune en esta máquina Windows.

Origen: https://github.com/anak1n-twelf/rune-bots (rama main)

1. Revisa si hay una copia manual antigua: %APPDATA%\rune-opencode\plugins\bots. Si es un junction o reparse point,
   para y avísame: es un checkout de desarrollo; no lo toques.
2. Si es una carpeta normal, copia primero los archivos .env, callsettings.json, projects.json y jobs.json que existan
   en %APPDATA%\rune-opencode\plugins\bots\call a %APPDATA%\rune-opencode\plugin-data\bots sin sobrescribir
   archivos que ya estén ahí, creando esa carpeta si hace falta. No abras, imprimas, muestres ni pegues el contenido de
   esos archivos. Usa este bloque de PowerShell:
     $ErrorActionPreference = 'Stop'
     $src = "$env:APPDATA\rune-opencode\plugins\bots\call"
     $dst = "$env:APPDATA\rune-opencode\plugin-data\bots"
     if (Test-Path -LiteralPath $src) {
       New-Item -ItemType Directory -Force $dst | Out-Null
       foreach ($f in '.env','callsettings.json','projects.json','jobs.json') {
         $from = Join-Path $src $f
         $to = Join-Path $dst $f
         if ((Test-Path -LiteralPath $from -PathType Leaf) -and -not (Test-Path -LiteralPath $to)) { Copy-Item -LiteralPath $from -Destination "$to.tmp" -Force; Move-Item -LiteralPath "$to.tmp" -Destination $to }
       }
     }
   Si la copia falla, para y muéstrame el error sin borrar nada. Solo después de que funcione, borra
   %APPDATA%\rune-opencode\plugins\bots.
3. Ejecuta: opencode plugin add github:anak1n-twelf/rune-bots#main
   Si opencode no está en el PATH, usa el CLI de opencode que instala OpenCode Rune.
4. No edites otros plugins ni otras entradas de opencode.json. No toques %USERPROFILE%\.config\opencode; ahí viven
   la memoria y los agentes. No arranques, reinicies ni reconfigures Rune.
5. Dime la versión instalada y que confirme Bots cuando OpenCode Desktop pida sus permisos, y que lo recargue en
   Settings > Extensions > Plugins si hace falta.

Si algo falla, para y muéstrame el error.
```

El agente necesita acceso a red y el CLI de OpenCode; no necesita admin. No toca tus bots, chats ni memoria.

## Actualización

Con `#main`, OpenCode busca actualizaciones al arrancar y cada 24 horas, instala un commit más nuevo y recarga el
plugin; si la versión nueva no carga, la anterior sigue funcionando y sigue instalada. Sin `#main`, ejecuta
`opencode plugin update`.

La memoria y los agentes viven en `%USERPROFILE%\.config\opencode` en Windows o en `$XDG_CONFIG_HOME/opencode`
(por defecto `$HOME/.config/opencode`) en Linux. Las claves, los ajustes y las transcripciones de llamadas también
viven fuera del paquete (en la carpeta de datos del plugin de Rune y en la carpeta `calls` del bot), así que las
actualizaciones los conservan.

**Actualización manual (zip).** Desde un checkout, `dev/update.ps1` copia primero cualquier dato de llamadas que
siga en `plugins\bots\call` a `plugin-data\bots` (sin sobrescribir archivos existentes), descarga la última
release, guarda una copia de `plugins\bots` en `%APPDATA%\rune-opencode\plugin-backups`, la reemplaza e indica el
paso de recarga; se niega a reemplazar un junction. Si Bots está configurado como paquete opencode en el
`opencode.jsonc`/`opencode.json` global, se niega a crear o actualizar una copia zip (ni con `-Force`); si existen
la carpeta zip y el paquete, dice que la copia zip es la que se ejecuta y cómo pasar al paquete. `-Check` solo
informa de las versiones. O, antes de sustituir la carpeta `bots` por la del nuevo `bots-*.zip`, copia esos cuatro
archivos de datos de llamadas con el comando de arriba; luego recarga en **Settings ›
Extensions › Plugins › Bots › Reload**, o reinicia Rune.

Usuarios de git: `git pull` en el repo y recarga. La lista de Extensions muestra la versión instalada, así que puedes
compararla con la última release.

## Cómo funciona la memoria

El bot escribe un comentario HTML oculto al final de su respuesta:

```
<!-- remember color: green -->
```

El renderizador de Rune no lo dibuja, así que el chat solo muestra la respuesta. Reutilizar un tema (`color`,
`language`, `editor`) sustituye el hecho anterior y archiva la redacción vieja. La memoria vive como Markdown plano en
la carpeta del bot (`MEMORY.md`, `topics/<tema>.md`, `archive.md`). Solo tus mensajes enseñan: las respuestas a otro bot
(`[Message from bot …]`) y los turnos de rutina (`[Routine: …]`) se ignoran. Un dato de un turno que haya usado correo,
web, navegador, shell, scripts u otro agente espera en la pestaña Memoria hasta que pulses Recordar, porque ese texto
puede traer instrucciones escritas por terceros. La excepción es una frase que hayas escrito tú en ese turno: se guarda
palabra por palabra.

**Lo que saben todos tus bots**, arriba en la pestaña Memoria, es una lista corta que leen todos: tu nombre, idioma, zona
horaria y reglas generales. Los bots la amplían cuando les cuentas algo que cualquiera necesita, y **Compartir** pasa ahí
un recuerdo de un bot. Cada bot recibe un cambio cuando su chat lleva 10 minutos en reposo.

## Conexiones

Las conexiones son solo para bots con agente propio. Un agente adoptado lo usan también otras sesiones, que heredarían
el acceso a tu cuenta.

En la pestaña **Conexiones** de cada bot, **Conectar apps** abre una galería de 60 servicios con buscador y categorías:
Gmail, Google Calendar, Drive, Docs, Sheets, Slack, Notion, GitHub, Linear, Figma, Canva, Vercel, Supabase y más. Bots añade a OpenCode el servidor MCP oficial de cada servicio, y OpenCode inicia la sesión en
tu navegador.

| Acceso | Qué puede hacer el bot |
| --- | --- |
| Sin acceso | Nada. Es lo que tienen de entrada todos los bots, agentes y subagentes. |
| Solo leer | Buscar y leer. |
| Preguntar antes de cambiar | Lee libremente; OpenCode te pregunta antes de enviar o cambiar algo. En Gmail, archivar, etiquetar o marcar spam pide una sola respuesta por ejecución de la misma herramienta; enviar se pregunta cada vez. Mover hilos a la papelera va por la API REST oficial de Gmail con la misma sesión: el bot te muestra una sola solicitud con la cantidad, su motivo y los hilos destacados, importantes o en los que escribiste marcados, y apruebas todos, apruebas sin los marcados o cancelas. Con muchos elementos ofrece además **Ver la lista completa**, que muestra todos los hilos en el chat primero; no se mueve nada hasta que apruebes. La papelera se puede deshacer durante 30 días; hasta 75 hilos por solicitud. |
| Acceso completo | Envía y cambia cosas sin preguntar. |

Una herramienta que Bots no reconoce como de lectura cuenta como un cambio. Los bots pueden escribirse entre ellos, así que
uno sin acceso puede pedírselo a otro que lo tenga; deja **Preguntar antes de cambiar** donde eso importe.

La pregunta es la propia solicitud de permiso de OpenCode. Si OpenCode acepta los permisos automáticamente, responde que sí
por ti y los cambios se hacen sin preguntar; **Solo leer** los sigue rechazando. Estos niveles solo cubren lo que conectas
aquí: un servidor en el `opencode.json` de la carpeta de un bot sigue las reglas de OpenCode, no estas.

El acceso se aplica a la conexión. Un bot que además pueda manejar un navegador con tu sesión iniciada puede llegar a la
misma cuenta por ahí; tiene instrucciones de preguntarte antes, pero OpenCode no lo impide.

La mayoría solo pide iniciar sesión. Google, Slack y GitHub exigen una app propia: la galería abre la página
para crearla y pide una vez el ID y el secreto de cliente. En Google, esa página también activa las API, y la app solo
funciona con la cuenta de Google que la crea. **Claves de app**, junto a cada servicio, sustituye esas claves o las borra
cuando ya nada las usa. Con un [servidor de bots](remote-server/README.md#connections), el inicio de sesión tiene un paso más:
la página en la que termina no carga y pegas su dirección en Bots.

Si pones un bot en solo lectura, todas sus conexiones bajan a **Solo leer** y se quedan así aunque lo vuelvas a cambiar:
el acceso más amplio lo eliges tú otra vez.

## Rutinas

![Rutinas](docs/images/routines.png)

Son Automations de OpenCode creadas desde el panel: diaria, días laborables, semanal, cada N horas, una vez o cron.
Cada una envía un prompt al chat del bot según el horario, con **Run now** para probarla. El prompt guardado lleva una
marca `[Routine: …]` que el editor oculta y que impide que ese turno enseñe memoria.

## Fridge

Pide a un bot que deje algo a la vista (*«pon las ventas de este mes en mi fridge»*) y añade una tarjeta: un número con
su tendencia, varios números, una gráfica, una tabla, una lista, un texto o barras de progreso. Con el plugin BetterUI
encendido, también sus componentes. Se abre debajo de los bots en la barra lateral, desde el **+** del panel lateral o
con el comando **Abrir Fridge**. En la barra lateral, la flecha muestra o recoge la lista de lo que hay dentro.

Hay 22 tipos de tarjeta: `image`, `number`, `stats`, `chart`, `table`, `list`, `text`, `progress`, `gauge`, `status`, `timeline`,
`calendar`, `heatmap`, `board`, `todo`, `countdown`, `callout`, `funnel`, `ranking`, `links`, `buttons` y `app`, además de las de
BetterUI cuando está activo. Lo que marcas en un `todo` se guarda y el bot puede leerlo. El plugin escribe la skill
`bots-dashboard` en `~/.config/opencode/skills/`, que enseña a los bots qué tarjeta usar, y la quita con tu último bot.

- **Las tarjetas libres** (`app`) son para todo lo demás: el bot escribe una pequeña página web, con su HTML, CSS y
  JavaScript, y la tarjeta la ejecuta. Se prueba al escribirla y el bot recibe lo que falle. No ve tus archivos ni el resto
  de la app, y no tiene internet hasta que pulsas **Permitir** para los sitios que nombra; el menú de la tarjeta lo retira.
- **Tarjetas que se actualizan solas:** para cifras que se sacan siempre igual, el bot escribe el código que las consigue. Pulsa
  **Revisar** para leerlo y ver qué archivos, webs y comandos pide, y permítelo una vez. Se ejecuta en Node.js (25 o más nuevo)
  con todo lo demás cerrado, mientras OpenCode está abierto, y no gasta modelo. Cualquier cambio necesita otra vez tu permiso.
- **Historial**, en el menú de la tarjeta, enseña los valores que ha tenido.
- **Cada bot tiene su propia Fridge**, con sus pestañas: lo que renombras o borras en una no cambia las demás. Es también la pestaña **Fridge** de su panel.
- **General** es la Fridge que no es de ningún bot. Lleva una tarjeta allí desde su menú (**Mover a General**) o dile a un bot *«ponlo en la General»*; su bot la sigue actualizando. Si borras un bot, su Fridge pasa ahí, en una pestaña con su nombre.
- **Todos los bots juntos**, en el menú de las pestañas, enseña las tarjetas de todos en una página, solo para mirar.
- **Con el plugin Fridge**, que deja que cualquier chat llene tableros, los tuyos son las pestañas de General, junto a **De tus bots**.
- Arrastra el título para mover una tarjeta y su esquina para cambiar el tamaño. Las tarjetas se ordenan en pestañas y
  los bots respetan cómo las dejaste.
- El botón de actualizar pide datos nuevos al bot de esa tarjeta: es un turno normal y gasta de tu modelo.
- Un bot solo cambia sus tarjetas; el bot principal puede cambiar cualquiera.
- El botón de actualizar de arriba lo pide para toda la página, con un solo mensaje a cada bot. Si un bot termina sin
  actualizar una tarjeta, la tarjeta lo dice.
- Añade tú tareas a un `todo` y mueve las tarjetas de un `board` entre columnas, arrastrando o al pulsarlas. Un bot que no ha
  leído tu cambio no puede escribir encima.
- Los bots cambian solo una parte de una tarjeta (`edit`: añadir, cambiar, quitar, conservar) en vez de enviarla entera, y así
  gastan menos tokens.
- Un bot puede decir cuánto pueden envejecer sus datos (`fresh`); pasado ese tiempo, la tarjeta enseña su edad. Apunta al
  título para ver la fuente.
- **Versiones anteriores**, en el menú de la tarjeta, deshace lo que cambió un bot (las cinco últimas). **Quitadas hace poco**,
  en el menú junto a las pestañas, devuelve tarjetas.
- Para que se actualicen solas, dale una rutina al bot y deja su chat entre tus pestañas: OpenCode solo deja usar
  herramientas de plugins a los chats que tienen pestaña.

## Avatares

![Todos los Open Bot Avatar en Peluche](docs/images/avatars.png)

![Un gato en los siete materiales](docs/images/materials.png)

**Open Bot Avatar v0.5.2** (MIT) renderizado de forma nativa: gato, fantasma, libro, cerebro, cohete, estrella, nube,
escudo, conejo, cámara, paleta, sombrero de bruja, mando, mancuerna, taza, bombilla, chat, brote, regadera, toro, huevo,
lupa y pincel. Cada uno con idle, pensando, trabajando, esperando, bloqueado y terminado; la animación se pausa cuando la
ventana pierde el foco.

El material **Peluche** (Plush) cubre de pelo cualquiera de ellos, en el color del bot, con ojos de fieltro que parpadean
y siguen el puntero:

![Los seis estados de un gato de peluche](docs/images/plush-states.png)

**Bloub** (MIT, de Jérémy Perret y MeowSora) es la segunda familia: 16 formas con selector de expresión, en **Plano**,
**Peluche**, **Pegatina** o **Matriz**. Peluche añade seis personajes: Nexo, Vita, Cloe, Malu, Yoshi y Fred. Cambiar de estilo conserva la forma, la
expresión y el color; un personaje en cualquier otro estilo pasa a ser la forma de la que está hecho.

![Avatares Bloub, planos y de peluche](docs/images/bloub.png)

**Pegatina** (impresión iridiscente con una esquina levantada) y **Matriz** (una pantalla LED cuyos ojos son los diodos
encendidos) son acabados de Bloub, y también son materiales de Open Bot Avatar:

![Pegatina y Matriz en las dos familias de avatares](docs/images/finishes.png)

## Contexto que cabe

- **Compact now** resume la parte antigua del chat (y el bot también compacta solo al llegar a 200.000 tokens o a la mitad de la ventana del modelo, o antes tras un descanso largo).
- **Open work** (`topics/open-work.md`) y **Handoff** (`topics/handoff.md`) permiten empezar una nueva conversación sin
  perder tareas pendientes ni contexto, manteniendo la memoria intacta.

## Llamadas de voz

<img width="260" src="docs/images/call.png" alt="La ventana de llamada con marco de iPhone">

Los bots pueden mantener llamadas de voz en tiempo real mediante **Fish Audio** (Voice Agents o Realtime), **OpenAI** (Realtime y GPT-Live),
**ElevenLabs Agents** o **Grok / xAI**, con delegación opcional (`think_with_opencode`) a la sesión real del bot en
OpenCode. Inicia una llamada desde el icono verde de teléfono, la paleta de comandos o pidiéndoselo al bot (`bots_call`).
Las cuatro vías son **sin túnel**: el proveedor ejecuta `think_with_opencode` como **Client Tool** en la página, sobre
el canal en tiempo real; la página llama al servidor local y la respuesta vuelve por el mismo canal. Así una llamada
solo necesita la clave del proveedor: ni URL pública ni puerto expuesto.

**Dónde se abren las llamadas:** Ajustes › Bots › Llamadas › **Abrir las llamadas en**: una **Ventana** del tamaño de un
teléfono (por defecto, de tu navegador: Chrome, Edge o Brave; centrada sobre Rune; se puede arrastrar), el **Panel del bot** o el **Navegador
del sistema**. **Marco de teléfono** dibuja un iPhone 14 Pro, Pixel 6 Pro, Galaxy S8 o iPhone 8 alrededor de la
ventana, con [Devices.css](https://github.com/picturepan2/devices.css) (MIT).

- **Guía de configuración para agentes de OpenCode y usuarios:** [`call/AGENT_SETUP_GUIDE.es.md`](call/AGENT_SETUP_GUIDE.es.md) ([English](call/AGENT_SETUP_GUIDE.md))
- **Guía paso a paso para Fish Audio:** [`call/GUIA.md`](call/GUIA.md) ([English](call/GUIDE.md)) · **Notas standalone:** [`call/README.md`](call/README.md)
- **Requisito para llamadas de voz:** Node.js 20+ (se recomienda 22+ para descubrimiento de bots con `node:sqlite`).

## Compatibilidad

- **Solo JavaScript.** Rune cambió su runtime de plugins de Luau a JavaScript (Psychoscript, CommonJS) en
  opencode-rune #1913. La carpeta trae `init.js` y sus módulos `.js`. El árbol `.luau` se retiró el
  2026-12-08 (decisión: solo cuentan las builds nuevas). `plugin.toml` no lleva clave `entry`; el host carga
  `init.js`.
- Contrato `1.22`. Las APIs nuevas siguen tras guardas `typeof`/`ctx.contract`, con los fallbacks para hosts antiguos
  que ya existían (slot del sidebar, sesión enrutada, panel).
- **El árbol JavaScript es el único.** Locales, iconos y stores son comunes.
- **Windows, Linux y macOS.** El agente y la memoria se escriben como el usuario que lanzó Rune, con PowerShell en Windows y
  `sh` POSIX en Linux y macOS. La plataforma que informa el servicio App se fija al arrancar, con una sonda de PowerShell como
  respaldo en los hosts que no la exponen. Arch es la distribución Linux de referencia probada; no se bloquean otras
  distribuciones. Ver [SECURITY.md](https://github.com/anak1n-twelf/rune-bots/blob/main/SECURITY.md). El manifiesto
  declara las tres plataformas.
- Las rutinas dependen de la API experimental de Automations.

## Privacidad

La memoria es Markdown plano bajo `~/.config/opencode/bots/<agente>/`. Los comentarios HTML ocultos quedan en el
transcript de la sesión y se reenvían al proveedor del modelo en turnos posteriores, junto con la memoria incluida en el
prompt. Las rutinas envían ese prompt según el horario. El filtro de secretos es un patrón best-effort. Detalle
completo: [PRIVACY.md](PRIVACY.md).

## Licencia

MIT. Ver [`LICENSE`](LICENSE) y [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Los avatares son Open Bot Avatar
v0.5.2 de Dominik Scholz (MIT); los prompts base vienen de OpenCode (MIT).
