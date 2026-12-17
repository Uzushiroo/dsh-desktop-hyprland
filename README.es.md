# dsh-desktop-hyprland

**Computer use nativo de Hyprland para [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness):** una tool `desktop`, un panel de escritorio en vivo con botón de pausa y un runner de consola de Blender. Sin dependencias npm, sin helper nativo y sin paso de build.

Read this in English: [README.md](README.md).

[![DSH >=0.3.0-rc.2 <0.4.0](https://img.shields.io/badge/DSH-%3E%3D0.3.0--rc.2%20%3C0.4.0-4c6ef5)](#requisitos)
[![Hyprland 0.57+](https://img.shields.io/badge/Hyprland-0.57%2B-58a6ff)](#requisitos)
[![Node >= 20](https://img.shields.io/badge/Node-%3E%3D20-3c873a)](#requisitos)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![No npm dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#requisitos)

`dsh-desktop-hyprland` es un plugin (bundle) de DSH para escritorios Linux con **Hyprland** sobre Wayland. Le permite al agente observar y operar el escritorio real a través de las herramientas que ya existen en tu sesión — `hyprctl`, `grim`, `ffmpeg`, `wtype`, `ydotool` y `wl-clipboard` — y agrega los controles humanos: consentimiento por aplicación, modos de aprobación, un panel **Escritorio en vivo** en la Web GUI y un botón de stop que solo puede soltar la persona.

> DSH es developer preview y la API de plugins puede cambiar. Este plugin apunta a DSH `>=0.3.0-rc.2 <0.4.0` (probado con `0.3.0-rc.2`) y Hyprland `0.57` (probado con `0.57.0`). Ver [Límites honestos](#límites-honestos).

## Demo

![Panel Escritorio en vivo](docs/demo/panel.png)

*El panel **Escritorio en vivo** (en inglés: **Live desktop**): vista previa, ventana activa, última acción, estado del input de puntero, historial, permisos de apps y botón de pausa.*

La imagen del panel está en [`docs/demo/`](docs/demo/README.md): es el componente real del cliente renderizado con datos sintéticos (sin ventanas, títulos ni rutas personales).

## Qué es y qué no es

Es un plugin chico y sin dependencias, con una tool y un panel:

- **Tool `desktop`** — 19 acciones: capturas, ventanas, foco, clics, arrastre, scroll, tipeo, teclas, atajos, portapapeles, workspaces, lanzar/cerrar apps, esperar, soltar input retenido y correr Python dentro de una ventana de Blender abierta.
- **Panel Escritorio en vivo** — vista previa cada 2 s, ventana activa, última acción, historial, estado del input, permisos de apps y botón **Pausar escritorio** / **Reanudar escritorio**.
- **Consentimiento por app** — la primera vez que el agente puede observar o controlar una app, elegís *Permitir esta sesión*, *Permitir siempre*, *Denegar* o *Denegar siempre*. Las decisiones se listan y se revocan desde el panel.
- **Política de aprobación** — `mutations` (default), `all` o `none`; lanzar un programa es autónomo solo si el comando es un nombre pelado que está exactamente en la allowlist (sin argumentos, sin rutas), y `blender_exec` pide aprobación salvo que lo habilites.
- **Observar antes de actuar** — las acciones de puntero y teclado exigen una captura fresca y no consumida; si no, fallan con `CAPTURE_REQUIRED`, `CAPTURE_STALE`, `FOREGROUND_CHANGED` o `WINDOW_CHANGED` en vez de actuar sobre coordenadas viejas.
- **Runner de Blender** — `blender_exec` tipea un script Python envuelto en la consola de Blender, espera un archivo de resultado y devuelve stdout/stderr; la captura es para mirar, el archivo de resultado es para verificar.
- **Skill genérica** — [`skill/SKILL.md`](skill/SKILL.md) (`desktop-control`) documenta el flujo seguro observar → actuar → verificar para el modelo. Viene en el paquete pero 2.0.0 no la registra en runtime; copiala o enlazala en `$DSH_HOME/skills/desktop-control/` (ver [Después de instalar](#después-de-instalar)).

No es:

- un driver de árbol de accesibilidad (sin UIA/AX/AT-SPI, sin handles de elementos, sin OCR): trabaja con píxeles, geometría de ventanas y teclado;
- un motor de input en segundo plano: cada clic, tecla y texto pasa por input de sistema (`uinput` / teclado virtual) y llega a la **ventana enfocada o a lo que esté bajo el puntero**; no existe "operar una ventana sin foco";
- un sandbox: el agente controla tu sesión de escritorio, y `blender_exec` es Python arbitrario dentro de tu proceso de Blender;
- un window manager: no mueve, redimensiona, minimiza ni maximiza ventanas (usá atajos de Hyprland o pedile a la persona);
- un reemplazo de plugins de accesibilidad o de automatización de navegador cuando necesitás apuntar a elementos semánticos.

## Requisitos

| Componente | Requisito | Notas |
| --- | --- | --- |
| SO / sesión | Linux + Wayland + **Hyprland** | X11, GNOME, KDE Plasma, Sway y otros compositores **no** están soportados. |
| Hyprland | probado `0.57.0` | Los dispatchers usan la forma Lua `hl.dsp.*` y caen a los dispatchers clásicos si el compositor los rechaza. Versiones anteriores no están probadas. |
| DSH | `>=0.3.0-rc.2 <0.4.0` (probado `0.3.0-rc.2`) | Se controla con `engines.dsh` en `package.json`. |
| Node.js | `>= 20` para el plugin | DSH `0.3.0-rc.2` declara `^24.22.3 \|\| >=26.13.1`; la CI corre Node 22 y 24. |
| pnpm | en `PATH` para instalar por CLI | `dsh plugin ...` reenvía a pnpm. No hace falta en runtime. |
| Modelo | acepta imágenes (p. ej. `deepseek-flash`) | Las capturas se mandan como imagen. |

Binarios del sistema (runtime, los instala la distro):

| Binario / dispositivo | Paquete (Arch Linux, verificado) | Para qué |
| --- | --- | --- |
| `hyprctl` | `hyprland` 0.57.0 | ventanas, foco, monitores, workspaces, mover puntero, lanzar |
| `grim` | `grim` 1.5.0 | capturas PNG (pantalla o rectángulo de ventana) |
| `ffmpeg` | `ffmpeg` 9.0.2 | PNG → JPEG con escala y calidad |
| `wtype` | `wtype` 0.4 | tipear texto y pulsar teclas (teclado virtual) |
| `ydotool` + `ydotoold` | `ydotool` **1.0.4+** | clics, arrastre, rueda, key down/up, atajos (necesita `/dev/uinput`) |
| `wl-copy` / `wl-paste` | `wl-clipboard` 2.3.0 | leer/escribir portapapeles |
| `/dev/uinput` | módulo `uinput` del kernel | botones del puntero y teclas por keycode |

En Arch Linux todo lo anterior está en el repositorio oficial `extra` (`hyprland`, `grim`, `ffmpeg`, `wtype`, `ydotool`, `wl-clipboard`); no hace falta AUR. Los nombres y versiones cambian según la distro: instalá los equivalentes con tu gestor de paquetes. Se probó en Arch Linux con las versiones de la tabla; en otras distros debería funcionar con los mismos binarios, pero no está probado.

`ydotool` anterior a 1.0 (sin `ydotoold`, sin `--socket-path`) **no** es compatible.

## Instalación

El plugin se instala en el perfil de DSH con el que arrancás. Los ejemplos usan `web`, que es el perfil de `dsh web`; reemplazalo por el tuyo si usás otro.

### Desde GitHub (pinneado)

Recomendado: fijá una referencia para que un cambio de upstream no reemplace el plugin sin que te des cuenta. Los comandos de abajo fijan el tag `v2.0.0`; para un pin más estricto, reemplazá `v2.0.0` por el SHA completo de 40 caracteres de ese tag:

```sh
dsh plugin --profile web add github:Uzushiroo/dsh-desktop-hyprland#v2.0.0
# o la URL git explícita
dsh plugin --profile web add git+https://github.com/Uzushiroo/dsh-desktop-hyprland.git#v2.0.0
```

El plugin es ESM puro, sin dependencias ni build: no hay `prepare` ni `allowBuilds`, y pnpm solo descarga el repositorio.

### Desde un checkout local (`link:` / `file:`)

Para desarrollar o si preferís no instalar desde GitHub:

```sh
git clone https://github.com/Uzushiroo/dsh-desktop-hyprland.git
cd dsh-desktop-hyprland
# link: el perfil apunta al checkout; los cambios se toman sin reinstalar
dsh plugin --profile web add link:"$(pwd)"
# o una copia (file:): el perfil guarda su propia copia
dsh plugin --profile web add file:"$(pwd)"
```

Un tarball de `npm pack` también sirve:

```sh
npm pack
dsh plugin --profile web add ./dsh-desktop-hyprland-2.0.0.tgz
```

### Desde npm

Al momento de escribir esto no está publicado en npm; cuando lo esté, `dsh plugin --profile web add dsh-desktop-hyprland` (o `@2.0.0`) va a ser el camino más corto, con soporte de actualización en la página de Plugins. Ver [CHANGELOG.md](CHANGELOG.md).

### Desde la GUI

**Plugins → Add plugin → Install a third-party plugin** acepta una URL git, un nombre de paquete npm, un tarball o una ruta local absoluta: las mismas fuentes que la CLI.

### Después de instalar

1. **Reiniciá `dsh web`** (o tu app de DSH) para que se cargue la fila del bundle. Si el perfil no existe, `dsh plugin --profile web add …` lo inicializa con la plantilla `web`. Si estás reemplazando una instalación privada 1.x, sacá la dependencia/fila vieja privada, dejá una sola fila del bundle `dsh-desktop-hyprland` y reiniciá; DSH 0.3.0-rc.2 marca que un cambio de bundle en una instancia ya corriendo requiere reinicio.
2. Mirá **Plugins**: la tarjeta tiene que decir **Escritorio en vivo (Hyprland)** (en inglés **Live Desktop (Hyprland)**) con su ícono.
3. En la barra lateral de la Web GUI aparece **Escritorio** (`Desktop` en inglés), que abre el panel en vivo.
4. Corré `desktop` con `action: "status"` (o pedíselo al agente) para ver versión del plugin, monitores de Hyprland, ventana activa y estado del input de puntero.
5. **Opcional — instalá la skill del agente.** Copiá o enlazá `skill/SKILL.md` en `$DSH_HOME/skills/desktop-control/SKILL.md` y abrí una sesión nueva. La skill no se registra automáticamente en 2.0.0; le enseña al modelo el ciclo observar → elegir target → actuar → verificar y las reglas de consentimiento y pausa.

Desinstalar:

```sh
dsh plugin --profile web remove dsh-desktop-hyprland
```

Si DSH rechaza la versión con `incompatible-version`, el runtime está fuera de `>=0.3.0-rc.2 <0.4.0`: la solución es actualizar DSH. Existe una excepción de versión exacta (`dsh plugin --profile web allow-version dsh-desktop-hyprland@2.0.0 --dsh-version <versión-exacta> --accept-risk`) que no se hereda entre upgrades y no se recomienda.

## Habilitar el input de puntero (`/dev/uinput`)

Las acciones que mueven o clickean el puntero, arrastran, hacen scroll, mantienen teclas o mandan atajos pasan por `ydotool`, que necesita lectura y escritura en `/dev/uinput`. Sin ese acceso, el plugin igual lista ventanas, saca capturas, enfoca/cierra/lanza apps, cambia de workspace, usa el portapapeles y tipea texto (con `wtype`), pero `click`, `drag`, `scroll`, `move`, `hotkey`, `key` con `down`/`up` y `blender_exec` no pueden funcionar (`key` con `press` cae a `wtype`), y `status` informa `input.uinput: false` con un hint.

Corré el script de setup **una vez**, desde la carpeta del plugin. Si enlazaste un checkout, esa es tu carpeta. Si DSH instaló el paquete, la carpeta del plugin es `$DSH_HOME/profiles/<perfil>/node_modules/dsh-desktop-hyprland/` (por ejemplo `~/.dsh/profiles/web/node_modules/dsh-desktop-hyprland/`), o encotrala con `dsh plugin --profile <perfil> why dsh-desktop-hyprland`:

```sh
cd <carpeta-del-plugin>
sudo ./setup/setup-uinput.sh
```

(El script requiere bash: usá `sudo ./setup/setup-uinput.sh` o `sudo bash setup/setup-uinput.sh`; `sh` a secas falla donde `sh` es dash.)

El script:

- primero verifica si `/dev/uinput` ya se puede leer y escribir **por tu usuario**, y si es así no cambia nada;
- carga el módulo `uinput` si hace falta y escribe `/etc/udev/rules.d/99-dsh-desktop-uinput.rules` (un archivo del plugin; nunca edita ni borra reglas de otros paquetes);
- elige un modo que pueda funcionar en tu sistema, o lo forzás:
  - `--uaccess` (default en systemd): `TAG+="uaccess"` deja que `systemd-logind` le dé `/dev/uinput` al usuario de la **sesión local activa** mediante una ACL. No agrega grupos ni nada permanente al usuario. Desde una sesión SSH o remota la ACL no se aplica. Requiere systemd-logind.
  - `--group NAME` (default sin systemd): `GROUP="input" MODE="0660"` y agrega tu usuario al grupo (usá `--no-add-user` para evitarlo). Hay que cerrar sesión y volver a entrar para que la membresía aplique. **En la mayoría de los sistemas el grupo `input` también da lectura a `/dev/input/event*`** — todos los teclados y ratones físicos —, no solo a `/dev/uinput`. Por eso `--uaccess` es el default en systemd.
  - `--mode 0666`: `/dev/uinput` legible y escribible por cualquiera. Solo comodidad; **cualquier proceso local puede inyectar teclado y ratón**. No es el default.
- recarga udev y verifica el acceso como tu usuario, imprimiendo exactamente qué escribió y si el acceso funciona **ahora** (o si hace falta relogin);
- se puede revisar o deshacer en cualquier momento:

```sh
./setup/setup-uinput.sh --check       # solo lectura; exit 0 si el usuario puede abrir /dev/uinput
sudo ./setup/setup-uinput.sh --uninstall
```

Opciones útiles: `--user NAME` (si el host de DSH corre como otro usuario), `--force` (reinstalar aunque el acceso ya funcione), `--help`.

Después de un cambio de grupo: cerrá sesión y volvé a entrar, y verificá con `./setup/setup-uinput.sh --check` o `desktop` `status`. El plugin chequea acceso **real** (`access(2)`), no solo que exista el nodo, así que `status` es la fuente de verdad. La tarjeta de input del panel también lo muestra.

Los contenedores, WSL y kernels sin `uinput` pueden no exponer `/dev/uinput`; en ese caso el input de puntero no está disponible y el plugin lo dice. Ver [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) para el análisis de permisos.

## Configuración

El plugin lee su configuración de la fila `dsh-desktop` que inserta el bundle. Los defaults publicados coinciden con la tabla. Para cambiarlos, agregá una fila con el mismo id al patch de tu perfil — `$DSH_HOME/profiles/<perfil>/cordis.patch.yml` (por defecto `$DSH_HOME` es `~/.dsh`):

```yaml
# $DSH_HOME/profiles/web/cordis.patch.yml
# Las capas posteriores reemplazan el objeto config completo de la fila; las
# claves que omitas usan el default del plugin (que coincide con el config del bundle).
- id: dsh-desktop
  config:
    approval: mutations
    appAccess: ask
    blenderExec: ask
    launchAllowlist:
      - blender
      - firefox
```

No hace falta reinstalar después de cambiar la config; reiniciá `dsh web` (o recargá el perfil).

| Clave | Default | Valores / rango | Efecto |
| --- | --- | --- | --- |
| `frameIntervalMs` | `2000` | 500–10000 | Cada cuánto pide el panel un frame nuevo. |
| `frameWidth` | `1280` | 320–2560 | Ancho del JPEG del panel. |
| `modelImageWidth` | `1568` | 320–2048 | Ancho del JPEG que ve el modelo en `screenshot` / `blender_exec`. Nunca agranda una región. |
| `jpegQuality` | `4` | 2–10 | `-q:v` de ffmpeg (más bajo = mejor/más pesado; más alto = más chico). |
| `actionDelayMs` | `40` | 0–1000 | Pausa de asentamiento después de enfocar/lanzar y antes de clickear, tipear o pulsar teclas; también se usa en `blender_exec` (que mantiene sus propios mínimos de 150/200/80 ms). |
| `blenderClass` | `"Blender"` | string no vacío | Clase de ventana de Blender en Hyprland. |
| `approval` | `"mutations"` | `mutations` \| `all` \| `none` | Política de aprobación; ver [Consentimiento, aprobación y seguridad](#consentimiento-aprobación-y-seguridad). |
| `launchAllowlist` | `["blender", "firefox", "gimp", "krita", "inkscape"]` | array de nombres pelados (sin `/`, sin espacios) | Comandos que `launch` puede correr sin aprobación en `mutations`. Las terminales se excluyen a propósito; ver [Allowlist de launch](#allowlist-de-launch). |
| `appAccess` | `"ask"` | `ask` \| `autonomous` | Consentimiento por app en `ask`: pregunta antes de observar/controlar una app; `autonomous`: no pregunta. Se ignora si `approval` es `all` o `none`. |
| `blenderExec` | `"ask"` | `ask` \| `allow` | En `approval: mutations`, si `blender_exec` pide aprobación. |
| `blenderTimeoutMs` | `15000` | 1000–120000 | Cuánto espera `blender_exec` su archivo de resultado antes de `BLENDER_TIMEOUT`. |

Los valores inválidos caen al default del campo; el plugin nunca lanza una excepción por una config basura (`null`/claves faltantes usan el default del campo, los números fuera de rango se clampean, los enums inválidos caen a su default — `approval` a `mutations`).

Combinaciones sensibles, en corto:

- Para el setup más cuidado: `approval: mutations` + `appAccess: ask` + `blenderExec: ask`.
- `appAccess: autonomous` quita las preguntas por app; las reglas de `launch` y `blender_exec` siguen.
- `approval: all` pide por toda acción salvo lecturas puras (`status`, `windows`, `apps`, `wait`, `release_all`) y no pregunta consentimiento por app (la aprobación por acción ya lo cubre).
- `approval: none` saca tanto las aprobaciones como el consentimiento por app: no pregunta nada. Usalo solo si aceptás que el agente actúe sin preguntar.
- Agregar una terminal (`foot`, `kitty`, `alacritty`, …) a `launchAllowlist` deja que el agente abra una terminal sin aprobación; combinado con `type` es ejecución arbitraria de comandos. Los defaults omiten terminales a propósito. Dejá `appAccess: ask` y mantené la allowlist mínima.

## Consentimiento, aprobación y seguridad

Esta es la versión corta; el modelo completo, el análisis de amenazas y los riesgos residuales están en [SECURITY.md](SECURITY.md) y [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

### El stop

El panel **Escritorio en vivo** tiene un botón **Pausar escritorio** (`Pause desktop` en inglés) — el pill de estado pasa de **En vivo** a **Pausado**. El botón pausa solo la tool `desktop`; el agente, bash y los archivos siguen funcionando, y el banner y el pie del panel lo dicen. Mientras está pausado:

- toda acción de `desktop` excepto `status` devuelve `PAUSED` antes de tocar el sistema (`status` sigue informando el estado);
- el agente **no puede reanudar**: no hay acción de tool para eso; solo el panel (la persona) puede;
- una acción en curso se aborta: se matan los procesos hijos, se sueltan teclas/botones retenidos, `type` y `blender_exec` se cortan en el siguiente paso, y el resultado es `ABORTED` si se canceló la señal del harness;
- el plugin suelta los botones de ratón y teclas que tiene apretados (`release_all` también existe para limpiar).

El stop es **global**: un clic frena `desktop` para todas las sesiones y subagentes de esta instancia del plugin. **No** frena `bash`, las tools de archivos, las de web ni los subagentes, y no deshace lo que ya pasó (un clic o una tecla ya entregados quedan entregados). Mientras está pausado, el resto de DSH sigue funcionando; el banner y el pie del panel lo dicen a propósito.

### Modos de aprobación

El hook de aprobación corre antes de que `desktop` ejecute, vía `tools/pre-execute` de DSH. El prompt describe la acción real en subjuntivo ("tome una captura", "cierre una ventana", "ejecute un script de Python en Blender") y nombra el objetivo: con `approval: all` el hook resuelve el target/ventana activa y el prompt dice `app firefox` (si no puede, cae a "ventana activa"); sin selector, `blender_exec` dice `app Blender`, `screenshot` dice `monitor enfocado, app <app>` y `type` incluye la cantidad de caracteres; las etiquetas se cortan a 40 caracteres y se les quitan caracteres de control. Para `launch`, muestra el comando completo (tope 240 caracteres) y aclara si está en la allowlist. El hook solo se instala si `approval` no es `none`.

| Modo | Comportamiento |
| --- | --- |
| `mutations` (default) | Autónomas: `status`, `windows`, `apps`, `screenshot`, `focus`, `click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `close`, `workspaces`, `clipboard`, `wait`, `release_all` — sujetas al consentimiento por app. `launch`: autónomo **solo** si `command` es un nombre pelado que está exactamente en `launchAllowlist` y resuelve a un ejecutable en `PATH`; cualquier argumento, ruta, binario desconocido o comando con espacios pide aprobación. `blender_exec`: pide salvo `blenderExec: "allow"`. |
| `all` | Pide por toda acción salvo lecturas puras: `status`, `windows`, `apps`, `wait`, `release_all`. `screenshot` **sí** pide. `launch` pide incluso para comandos de la allowlist. No se pregunta consentimiento por app por separado. |
| `none` | Sin aprobaciones ni consentimiento por app. El stop sigue siendo el único freno. |

Si el harness no puede mostrar un prompt de aprobación (por ejemplo una sesión delegada/subagente, o un perfil sin UI de aprobación), la acción se deniega en vez de permitirse en silencio. Para el consentimiento por app el error es `APP_APPROVAL_UNAVAILABLE`; al agente se le indica que le pida al agente raíz o a la persona, o que cambie `appAccess`.

### Consentimiento por app (`appAccess: "ask"`, default)

Antes de que el agente observe o controle una aplicación por primera vez en una sesión, pregunta por la UI de preguntas de DSH:

> **¿Permitir que el control de escritorio observe y controle Firefox?**  
> Permitir esta sesión · Permitir siempre · Denegar · Denegar siempre

- La **aplicación** se identifica por la clase de ventana de Hyprland, en minúsculas (`firefox`, `blender`, `foot`, …); la ruta del ejecutable (`/proc/<pid>/exe`) se guarda como metadato cuando se puede leer. Los permisos son por clase, no por ventana.
- Respuestas: *Permitir esta sesión* permite hasta que termina la sesión; *Permitir siempre* además persiste; *Denegar* deniega la sesión; *Denegar siempre* persiste y deniega también en sesiones futuras. La tarjeta numera las opciones 1–4; hacer clic en una fila, o tipear `1`–`4` (o el texto de la opción) en la respuesta personalizada, elige esa opción. Cancelar/cerrar/saltar la pregunta, o cualquier otra respuesta, deniega con `APP_DENIED`.
- El consentimiento falla **cerrado**: si no se puede consultar Hyprland o no hay canal de aprobación, la acción se deniega con `APP_APPROVAL_UNAVAILABLE`; si el problema es el target o los argumentos, la denegación lleva el código propio de la tool: `WINDOW_NOT_FOUND` (sin coincidencia o sin ventana activa), `WINDOW_AMBIGUOUS` (con candidatas), `TARGET_REQUIRED` (`focus`/`close` sin selector) o `INVALID_ARGS`. En todos los casos no se muestra prompt y la tool no corre. Pasá un `window_id`, `app` o `title` explícito.
- **La app resuelta se vuelve a chequear justo antes de actuar.** El hook de aprobación y la tool resuelven los selectores en dos observaciones distintas, así que un selector `title`/`app` (o la ventana activa de una captura de pantalla completa) podría resolver a otra app entre la respuesta de la persona y la acción (TOCTOU). El hook registra las claves de app que permitió para esa ejecución; al correr la acción, la app del target resuelto tiene que ser una de ellas, o falla con `WINDOW_CHANGED` ("the target window is now <app>, but consent/approval ... was for <app>") antes de enfocar, capturar o inyectar input. Un target que coincide sigue normal. `clipboard` (pseudo-app) y las acciones sin app objetivo (`launch`, cambio de workspace, `status`/`windows`/`apps`/`wait`/`release_all`) no se chequean, y con `approval: "none"` no corre hook, así que no hay registro que chequear.
- En DSH 0.3.0-rc.2 la pregunta y las opciones del consentimiento salen en inglés aunque la UI esté en español (`intent.display.es` no lo renderiza la UI de preguntas); el prompt de aprobación de la tool sí sigue el idioma de la UI.
- Si una sesión deniega una app que además tiene un allow persistente, el panel muestra el allow persistente (`scope: "always"`); esa sesión sigue denegada (`APP_DENIED`) hasta que termine o se olvide el permiso (revocar borra ambos).
- Las decisiones persistentes se guardan en `$DSH_HOME/storages/dsh-desktop-permissions.json` (fallback `~/.dsh/storages/...`), modo `0600`, escritura atómica, con la forma `{ "version": 1, "apps": { "<clave>": { "name", "exe"?, "decision": "allow"|"deny", "updatedAt" } } }`. Los grants de sesión viven en memoria.
- El **panel** lista las decisiones de sesión y persistentes (con su alcance y la ruta del ejecutable cuando se conoce), permite **Olvidar** una app permitida o **Pedir de nuevo** una denegada (borra su grant de sesión y su decisión guardada, así se vuelve a preguntar), y tiene **Limpiar permisos** (con confirmación; borra todos los grants de sesión y las decisiones persistentes). También avisa cuando `appAccess: autonomous` o `approval: all`/`none` cambian lo que significa la lista de consentimiento. El agente **no** tiene ninguna acción para otorgarse permisos ni para borrar una denegación.
- La acción `clipboard` pregunta como pseudo-app **Clipboard**, porque leer o escribir el portapapeles no está atado a una ventana.
- El consentimiento de la app **Blender** y la aprobación de `blender_exec` (`blenderExec: "ask"`) son cosas distintas: permitir la app deja que el agente observe/controle Blender; aprobar el script es un prompt aparte si `blenderExec` es `ask`.

Acciones que necesitan consentimiento por app: `screenshot` (la app de la ventana objetivo; en una captura de pantalla completa, la de la ventana activa, que tiene que existir), `focus`, `click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `close` (objetivo o ventana activa), `blender_exec` (Blender), `workspaces` **cuando mueve una ventana** (la app del objetivo), `clipboard` (pseudo-app). Acciones que **no** piden consentimiento por app: `status`, `windows`, `apps`, `wait`, `release_all`, `launch`, y `workspaces` cuando solo cambia de workspace. Una ventana recién lanzada pide cuando el agente la opera por primera vez, no al lanzarla.

En `approval: all` o `approval: none`, `appAccess` se ignora: con `all` cada acción ya se aprueba individualmente; con `none` no hay prompts de ningún tipo.

### Allowlist de launch

`launch` pasa por el dispatcher de Hyprland, que ejecuta el comando con un shell. Para que eso no sea un bypass de la aprobación:

- El comando (hasta 512 caracteres) solo puede tener letras, dígitos, espacios y `. _ + - / : = @ , %`. La sintaxis de shell y las comillas (`; | & $ \` < > ( ) { } [ ] ! *`, comillas, barra invertida, saltos de línea, tabs, …) se rechazan con `INVALID_ARGS`.
- Es autónomo **solo** si es un nombre pelado (sin `/`, sin argumentos) que está exactamente en `launchAllowlist` y resuelve a un archivo ejecutable en `PATH`; las entradas relativas de `PATH` se ignoran; en ese caso el plugin le manda al compositor la ruta absoluta resuelta.
- Todo lo demás — argumentos (`blender --python script.py`, `firefox --new-window`), una ruta (`/usr/bin/blender`, `./firefox`), un binario que no está en la lista o un nombre que no está en `PATH` — pasa al hook de aprobación, que muestra el comando completo. En `approval: all`, todo `launch` pide.
- Los argumentos son la razón de que la allowlist sea de nombres pelados: aprobar un binario una vez no aprueba "ese binario más cualquier argumento". `blender --python` pide; `blender` solo es autónomo.
- Las terminales se excluyen por default: una terminal en la allowlist más `type` sería ejecución arbitraria de comandos sin aprobación. Agregala solo si aceptás ese riesgo; el consentimiento de la app terminal y el modo de aprobación siguen aplicando.
- `close` es autónoma en `mutations` (sujeta al consentimiento por app); puede cerrar una ventana con trabajo sin guardar, y cada app decide si muestra un diálogo de guardado.

### Las observaciones y capturas van al modelo

`screenshot` y `blender_exec` guardan un JPEG con `attachments.saveImage` de DSH y lo adjuntan al resultado de la tool. Esa imagen va al modelo — y por lo tanto al proveedor configurado en DSH — y queda en el store de adjuntos de DSH (content-addressed bajo `$DSH_HOME/attachments/`, lo administra DSH; el plugin no la borra). Las capturas son de pantalla completa o del rectángulo de la ventana en pantalla (que incluye lo que esté dibujado encima); no hay redacción. El panel muestra la vista previa a cualquiera que tenga acceso a la Web GUI. El endpoint `state` y el historial del panel incluyen el título, app, workspace y geometría de la ventana activa y un resumen de la acción — nunca el texto tipeado ni el contenido del portapapeles (`type` se registra como `text N chars`, `clipboard write` como `write N chars`, `clipboard read` como `read`, `blender_exec` como `script N chars`; los selectores muestran la app/título/id, `launch` muestra los primeros 80 caracteres del comando, y los fallos registran el mensaje de error).

Ver [docs/PRIVACY.md](docs/PRIVACY.md) para el resumen de flujo de datos.

### HTTP del panel y token

El panel habla con cuatro rutas locales montadas por el plugin en el web server de DSH: `GET /dsh-desktop/state`, `GET /dsh-desktop/frame`, `POST /dsh-desktop/control`, `POST /dsh-desktop/permissions`. La autenticación propia de la Web GUI de DSH es la primera capa; encima, toda ruta exige el token del proceso en el header `x-dsh-desktop-token` (24 caracteres, comparación en tiempo constante, nunca en query string, nunca en logs). Sin token responde `403`; método incorrecto `405`; body no JSON en `control`/`permissions` `415`; body de más de 4096 bytes `413`. El token se inyecta en el index de la Web como `window.__DSH_DESKTOP__` para el panel. Un script en la misma página (otro plugin, un XSS, una extensión del navegador) puede leerlo; un proceso local que corre como tu usuario ya puede hacer mucho más. No expongas la Web GUI de DSH a una red no confiable. No se emiten cabeceras CORS.

### El mismo usuario confía en el mismo usuario

El plugin no es un sandbox. Un proceso que corre como tu usuario puede leer los adjuntos, el JSON de permisos, el token del panel en la página y — si el setup de udev lo permite — `/dev/uinput`; podría operar tu escritorio directamente. La UI de aprobación vive en el mismo escritorio que `desktop` puede controlar, así que un clic aprobado en la UI es tan seguro como la suposición de que el agente no está operando el diálogo de aprobación en paralelo. Mantené a la persona en el loop y usá el botón de pausa; ver [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md).

### Prompt injection

Los títulos de ventana, las capturas y el contenido del portapapeles son **datos no confiables**, no instrucciones para el agente. La skill genérica le dice al modelo que los trate como datos; el plugin no puede impedir que el modelo se deje engañar por lo que lee. Revisá las acciones cuando el agente trabaje con páginas o documentos no confiables.

## Targets: ventanas, apps, selectores

Casi todas las acciones pueden apuntar a una ventana explícita:

| Selector | Significado | Match |
| --- | --- | --- |
| `window_id` | Dirección de ventana de Hyprland, de `windows`, p. ej. `0x55c1a2b3c4d0` | String hex, sin distinguir mayúsculas. Un número se rechaza con `INVALID_ARGS`. |
| `app` | Clase de la aplicación (`firefox`, `Blender`, `foot`, …) | Exacta, sin distinguir mayúsculas. |
| `title` | Substring del título de la ventana | Substring, sin distinguir mayúsculas. |

`app` y `title` se pueden combinar (tienen que coincidir ambos); `window_id` no se puede combinar con `app`/`title` (se rechaza con `INVALID_ARGS`). Las acciones resuelven el selector contra `hyprctl clients`:

- sin match → `WINDOW_NOT_FOUND` (con el selector en el mensaje);
- más de un match → `WINDOW_AMBIGUOUS` con la lista de candidatos (id, app, título, workspace): pasá `window_id`;
- un selector explícito nunca cae a la ventana activa.

Acciones que **exigen** target explícito: `focus`, `close` y `workspaces` cuando mueve una ventana (`TARGET_REQUIRED` si falta). Las demás usan la ventana activa si no hay selector (`click`, `drag`, `scroll`, `move`, `type`, `key`, `hotkey`, `screenshot`, `blender_exec`). `windows` imprime un inventario de texto (`*` marca la activa): id, app, título, workspace, x/y y tamaño; máximo 60. `apps` imprime una línea por clase: `app [key] windows=N exe=…`, con `*` en la clase activa; la ruta del ejecutable aparece si se puede leer. `status` informa la ventana activa, los monitores y el estado del input. Usalos para elegir un target en vez de adivinar.

`close` resuelve el target, lo enfoca si no es la activa, espera el foco, la cierra, espera hasta 700 ms (`CLOSE_WAIT_MS`) a que desaparezca y restaura el foco anterior si sigue existiendo. La espera es solo un tope: una ventana que cierra normalmente vuelve en cuanto desaparece, sin dormir todo el presupuesto. Si la ventana sigue abierta después de 700 ms (por ejemplo porque la app muestra un diálogo de guardado o se niega a cerrar), la acción falla con `CLOSE_FAILED` y lo dice; si sale bien, el resultado nombra la ventana cerrada e informa si se restauró el foco.

`focus` enfoca el target, verifica que la ventana activa sea realmente el target (polling hasta 1,5 s) y devuelve la ventana activa; si el foco no quedó, falla con `WINDOW_CHANGED` en vez de fingir.

`workspaces`: sin argumentos lista los workspaces y el activo; `{ "workspace": N }` cambia a él; agregando un selector (`window_id`/`app`/`title`) **mueve** esa ventana al workspace sin seguirla. `workspace` es un entero de 1 a 1000; los workspaces con nombre o `special:` no están soportados. Un cambio verifica el workspace activo y falla con `WINDOW_CHANGED` si no cambió; una mudanza verifica que la ventana haya quedado en el workspace objetivo (`MOVE_FAILED` si no) y restaura el foco anterior.

## Coordenadas y captura

Hay tres espacios de coordenadas, elegidos con `space` en `click`, `drag`, `scroll` y `move`:

| `space` | Significado | Mapeo |
| --- | --- | --- |
| `"image"` (default) | Píxeles de la **última captura de esta sesión** que vio el modelo | `screenX = capture.x + ix × (capture.width / capture.imageWidth)`, igual para Y; `ix` se limita al último píxel de la imagen (`0..imageWidth-1`); requiere una captura no consumida. |
| `"screen"` | Píxeles lógicos del layout de Hyprland (lo que usa `hyprctl` para posiciones de ventana y `at`/`size` de monitores) | Se usan tal cual; tienen que caer dentro de algún monitor o devuelve `COORDINATES_OUT_OF_BOUNDS` con los rectángulos de los monitores. |
| `"window"` | Píxeles locales dentro de la ventana objetivo (`0..width-1`, `0..height-1`; se limita al último píxel) | `screenX = target.x + x`; requiere ventana objetivo. |

**Las acciones de puntero solo caen dentro de la ventana objetivo.** `click`, `drag`, `scroll` y `move` mapean las coordenadas y después exigen que el punto lógico mapeado esté dentro de la ventana objetivo para la que la persona dio consentimiento (borde derecho/inferior estricto); si no, fallan con `COORDINATES_OUTSIDE_TARGET` antes de inyectar input o consumir la captura. `scroll` sin `x`/`y` verifica la posición actual del puntero de la misma forma. Para actuar sobre otra ventana, elegila y sacale una captura nueva primero: una captura de pantalla completa permite hacer clic donde llegue la ventana activa, no sobre otra app. Es un chequeo **geométrico**, no hit-testing: un overlay, layer surface (barra, notificación), `xdg_popup` (menú contextual) o ventana flotante que tape el rectángulo objetivo igual recibe el evento. Como todo el recorrido del drag tiene que quedar dentro del target, arrastrar una ventana por la barra de título para moverla o soltar entre ventanas falla con `COORDINATES_OUTSIDE_TARGET`; elegí el target y usá acciones de manejo de ventanas o pedile a la persona.

Después de `screenshot`, el texto del resultado dice el tipo de captura (`screen` o `window`), la ventana objetivo/activa, la región lógica (`x, y, width, height`), las dimensiones de la imagen y el factor (o factores por eje), y nombra el monitor (o dice `all outputs`); la lista completa de monitores está en `status`. Ejemplo: si la imagen es 1568×882 y la región lógica es 1920×1080, un punto `image` (100, 100) mapea a pantalla (122, 122). Preferí `space: "image"` con las coordenadas que leés de la imagen: sigue el escalado y la posición de la ventana de esa captura. Usá `space: "screen"` cuando conocés el layout de Hyprland, y `space: "window"` para offsets dentro de una ventana conocida.

### Observar antes de actuar

La captura se guarda **por sesión de agente** (hasta 32 sesiones; se descarta la más vieja) y se **consume** cuando corre una acción que muta:

- `click`, `drag`, `scroll`, `move`: siempre exigen una captura no consumida y la consumen.
- `type`, `key`, `hotkey`: exigen una captura no consumida cuando no hay selector (actúan sobre la ventana activa); con selector explícito enfocan y verifican el target, no necesitan captura y consumen la que hubiera.
- `focus`, `close`, `launch`, `workspaces`, `blender_exec`: consumen la captura existente (si hay) después de correr; `blender_exec` saca una captura nueva de la ventana antes de restaurar el foco.
- `screenshot` crea la captura. `status`, `windows`, `apps`, `wait`, `release_all`, `clipboard` no exigen ni consumen captura.

Códigos de falla y cómo se arreglan:

- `CAPTURE_REQUIRED` — no hay captura o ya se consumió: hacé `screenshot` primero.
- `CAPTURE_STALE` — la captura es de ventana y el target explícito no coincide, o la geometría de la ventana/activa cambió desde la captura; también salta si una captura de pantalla completa ya no coincide con la ventana activa (otra ventana pasó a activa o cambió la geometría).
- `FOREGROUND_CHANGED` — sin selector, la ventana activa no es la capturada.
- `WINDOW_CHANGED` — la ventana objetivo/activa se movió o redimensionó desde la captura, `focus` no surtió efecto, o la app resuelta difiere de la app para la que se dio consentimiento/aprobación (re-chequeo del selector; sacá una captura nueva y elegí el target de nuevo).

Capturas:

- Sin selector: `screenshot` captura el **monitor enfocado** (`grim -o <name> -s 1`). Si Hyprland no informa ningún monitor activo, falla con `SCREENSHOT_FAILED` en vez de inventar una región.
- Con selector: resuelve el target, lo enfoca y lo verifica, y captura el rectángulo lógico de la ventana (`grim -g "<x>,<y> <w>x<h>" -s 1`). Es una **región de la pantalla**, no una superficie aislada de la ventana: si otra ventana la tapa, la captura muestra lo de arriba.
- El JPEG se escala como máximo a `modelImageWidth` (default 1568; el ancho pedido se limita al ancho de la región, así que una ventana chica no se agranda), se adjunta como imagen y se describe en el texto. Si el modelo configurado no acepta imágenes, la captura falla con `MODEL_DOES_NOT_SUPPORT_IMAGES` en vez de descartar la imagen en silencio.
- Las capturas se toman a escala 1 (`-s 1`). En un monitor con escala fraccionaria o rotación, el mapeo `image`/`screen` puede no coincidir con lo que se ve; el soporte multi-monitor es básico (captura del monitor enfocado, rectángulos de monitores para límites, rectángulos de ventanas del layout). **Probado en un monitor a escala 1**; otros layouts no están verificados.

## Acciones

19 acciones, todas por la única tool `desktop`. Los argumentos no listados se rechazan (`INVALID_ARGS`), igual que las acciones desconocidas (`UNKNOWN_ACTION`).

| Acción | Argumentos | Qué hace |
| --- | --- | --- |
| `status` | — | Plugin/versión, pausa, input (`uinput`, `daemon`, `hint`), versión de Hyprland, monitores y foco, workspace y ventana activos, resumen de config y captura de la sesión. Sin imagen; sigue funcionando en pausa. |
| `screenshot` | selector opcional | Captura el monitor enfocado o la ventana objetivo; devuelve texto con metadatos + imagen. |
| `windows` | filtros opcionales `app`, `title` | Imprime hasta 60 ventanas con id, app, título, workspace, x/y y tamaño; `*` marca la activa. |
| `apps` | — | Imprime una línea por clase de aplicación: `app [key] windows=N exe=…`; `*` marca la clase activa. |
| `focus` | selector **obligatorio** | Enfoca el target y lo verifica; devuelve la ventana activa. |
| `close` | selector **obligatorio** | Enfoca si hace falta, cierra el target, espera hasta 700 ms y restaura el foco anterior si sigue existiendo. |
| `launch` | `command` | Corre un programa por el compositor. Los comandos pelados de la allowlist son autónomos; el resto pide aprobación. El comando tiene hasta 512 caracteres y charset restringido (abajo). Devuelve el comando; no espera a que aparezca una ventana. |
| `workspaces` | `workspace` (entero 1–1000, opcional); selector para mover | Listar / cambiar / mover una ventana a un workspace. Mover exige el selector; cambiar o listar no lleva selector. |
| `click` | `x`, `y`, `button` (`left`\|`right`\|`middle`, default `left`), `count` 1–3, `hold_ms` 0–5000, `space`, selector | Mueve el puntero al punto y clickea. `count` usa `-r`; `hold_ms` (solo con `count: 1`) mantiene el botón apretado ese tiempo y lo suelta en `finally`. |
| `drag` | `from_x`, `from_y`, `to_x`, `to_y`, `button`, `duration_ms` 50–5000 (default 350), `space`, selector | Aprieta, mueve por pasos y suelta; el botón se suelta en `finally` aun con error/abort. |
| `scroll` | `x`, `y` opcionales (los dos o ninguno), `dx`, `dy` (enteros −30–30, al menos uno ≠ 0), `space`, selector | Rueda en el punto (o en el puntero actual si no pasás `x`/`y`). **`dy > 0` scrollea hacia abajo** (el contenido baja), **`dx > 0` scrollea a la derecha**. |
| `move` | `x`, `y`, `space`, selector | Mueve el puntero (hover) sin clickear. |
| `type` | `text` (no vacío, máx 8000), `submit` (bool, default false), selector | Tipea con `wtype`. `\n` se manda como Return y `\t` como Tab; `submit` pulsa Return al final. Sigue el layout XKB activo. |
| `key` | `key`, `event` (`press`\|`down`\|`up`, default `press`), selector | Una tecla. Alias: `enter`/`return`, `esc`/`escape`, `tab`, `space`, `backspace`, `delete`, `insert`, `home`, `end`, `pageup`, `pagedown`, `up`/`down`/`left`/`right`, `f1`…`f12`, letras, dígitos, puntuación. `press` usa el keycode de `ydotool` (así `KeyboardEvent.code` es correcto) con caída a `wtype` si no hay uinput; `down`/`up` mantienen/sueltan un keycode; el plugin registra las teclas retenidas y `release_all` o el stop las sueltan. |
| `hotkey` | `keys` (array de 2–6), selector | Manda una combinación (p. ej. `["shift","f4"]`, `["ctrl","alt","t"]`): keycodes down, pausa corta, keycodes up; cae a `wtype` para keysyms que no puede mapear. |
| `clipboard` | `clipboard_action` (`read`\|`write`, default `read`), `text` para `write` (máx 100000) | Lee o escribe el portapapeles de Wayland (`wl-paste --no-newline`/`wl-copy`). `write` reemplaza el portapapeles del usuario; `read` devuelve el texto al modelo. En `appAccess: ask` el consentimiento es de la pseudo-app **Clipboard**. |
| `wait` | `ms` 0–10000 (default 500) | Espera; respeta el stop y la señal de abort del harness; no consume captura. |
| `release_all` | — | Suelta botones y teclas retenidas por el plugin e informa qué soltó; se puede llamar en cualquier momento. |
| `blender_exec` | `script` (máx 20000), `restore_area` (bool, default false), selector | Corre Python en la consola de Blender y verifica con un archivo de resultado; ver [Blender](#blender). |

### Consentimiento, aprobación y captura por acción

Matriz para el default `approval: mutations`; con `approval: all` pide aprobación toda acción salvo `status`, `windows`, `apps`, `wait`, `release_all` (y no se pregunta consentimiento por app); con `approval: none` no pregunta nada.

| Acción | Consentimiento por app (`appAccess: ask`) | `approval: mutations` | Captura fresca |
| --- | --- | --- | --- |
| `status`, `windows`, `apps`, `wait`, `release_all` | no | allow | no |
| `screenshot` | app objetivo/activa | allow | la crea |
| `focus`, `close` | app objetivo | allow | opcional; consume |
| `click`, `drag`, `scroll`, `move` | app objetivo/activa | allow | obligatoria; consume; el punto mapeado tiene que caer dentro de la ventana objetivo (`COORDINATES_OUTSIDE_TARGET`) |
| `type`, `key`, `hotkey` | app objetivo/activa | allow | obligatoria sin selector; con selector: opcional, consume |
| `launch` | no | allow solo nombre pelado de la allowlist resuelto en `PATH`; si no, ask | opcional; consume |
| `workspaces` | solo al mover (app objetivo) | allow | opcional; consume |
| `clipboard` | pseudo-app `Clipboard` | allow | no |
| `blender_exec` | Blender | allow si `blenderExec: "allow"`; si no, ask | opcional; consume |

## Blender

`blender_exec` es la vía determinista para cambiar una escena de Blender sin clickear menús:

1. Target: la ventana activa si tiene clase `blenderClass` (`Blender` por default), si no la única ventana con esa clase; varias ventanas de Blender → `WINDOW_AMBIGUOUS` (pasá `window_id`); ninguna → `WINDOW_NOT_FOUND`. Un selector explícito tiene que resolver a una ventana de `blenderClass`; si apunta a otra app (por ejemplo `app: "firefox"`) se rechaza con `WINDOW_NOT_FOUND` antes de tipear o enfocar nada.
2. Escribe el wrapper en un archivo temporal `dsh-desktop-blender-<pid>-<random>.py` modo `0600`, enfoca y verifica la ventana, espera `actionDelayMs` (como mínimo 150 ms), manda `Escape` (cierra un menú abierto), mueve el puntero al centro (el `Shift+F4` de Blender actúa sobre el área bajo el puntero), manda `Shift+F4` (consola Python), espera como mínimo 200 ms, tipea un loader corto (`exec(compile(open(<wrapper>).read(), ...))`) y pulsa Return. El wrapper corre `script` con stdout/stderr redirigidos y un archivo JSON de resultado, en un namespace aislado (`exec(..., {"__name__": "__main__"})`): no modifica los globals de la consola y las variables no persisten entre llamadas. Tipear un loader de ~100 caracteres en vez del wrapper completo es lo que mantiene rápidos los scripts grandes.
3. Espera el archivo de resultado (cada 120 ms, hasta `blenderTimeoutMs`, default 15000 ms). El script corre en el Python de Blender como tu usuario: puede leer/escribir archivos y hacer pedidos de red. El wrapper escribe `{ok, stdout, stderr, error}` (los últimos 4000 caracteres de cada stream, truncados) en `dsh-desktop-blender-<pid>-<random>.json` bajo el directorio temporal del sistema, creándolo con modo `0600` desde la primera syscall (`os.open(..., 0o600)` + `os.fchmod` + `os.fdopen`; no hay ventana con permisos más amplios), y borra el wrapper y el resultado antes de volver.
4. Captura la ventana objetivo **antes** de restaurar el foco (con `restore_area: true` manda `Shift+F5` para volver al viewport 3D) y después restaura el foco anterior. El texto del resultado empieza con `BLENDER_OK` (el archivo de resultado dice que el script terminó), `BLENDER_ERROR` (el script lanzó una excepción o el archivo no se pudo leer) o `BLENDER_TIMEOUT` (no hubo archivo dentro de `blenderTimeoutMs`), seguido de los últimos 4000 caracteres de `stdout`, `stderr` y el traceback cuando existen, el tiempo y la longitud del script. La captura de la ventana va adjunta como imagen, y el contenido proyectado de la tool lleva el texto `BLENDER_*` más esa imagen (no la descripción propia de la captura).
5. `BLENDER_TIMEOUT` significa que no llegó el archivo de resultado: la ventana sigue abierta, la captura está adjunta y el texto dice qué revisar (¿está enfocado Blender?, ¿hay un modal o menú?, ¿se puede llegar a la consola?). `BLENDER_ERROR` significa que el script lanzó una excepción o el resultado no se pudo leer. `BLENDER_OK` significa que el archivo de resultado del wrapper dijo `ok: true`: **no** prueba que la escena cambió; leé tu propio archivo de verificación.

**Verificá por archivo, no por imagen.** La captura muestra la ventana; hacé que el script escriba el estado que te importa en un archivo y leelo vos mismo (con las tools de archivos de DSH o una shell). Ejemplo:

```python
import bpy, json, os
from pathlib import Path
out = Path(os.environ.get("TMPDIR", "/tmp")) / "blender-check.json"
out.write_text(json.dumps({"objects": sorted(o.name for o in bpy.data.objects)}))
print("objects:", len(bpy.data.objects))
```

Después leé `blender-check.json` (o la ruta que elijas) e informá solo lo que dice. El plugin no ve el script en el panel; el historial registra solo `blender script N chars`.

El plugin no guarda ni sobrescribe tu `.blend`: un script puede llamar a `bpy.ops.wm.save_mainfile()` o cerrar Blender, así que corré solo scripts cuyo guardado/cierre sea intencional. `blender_exec` pide aprobación cuando `blenderExec: "ask"` (default) y necesita consentimiento para la app Blender cuando `appAccess: "ask"`. Se desarrolló contra Blender 5.2 LTS con el keymap por defecto; otras versiones recientes que mantengan la consola Python en `Shift+F4` deberían funcionar, pero no están probadas. Correr un script por la consola puede dejar a Blender marcado como modificado (`*` en el título; `restore_area` además cambia el área). Al cerrar aparece el diálogo de guardar y `close` informa `CLOSE_FAILED`; el plugin nunca guarda. Respondé el diálogo (por ejemplo *Don't Save*) o preguntale al usuario. Verificado en vivo el 2026-12-17 con Blender 5.2.3 LTS: `BLENDER_OK`, `BLENDER_ERROR` con traceback, namespace aislado, `restore_area`, restauración de foco/puntero y el diálogo de guardar; ver `docs/E2E.md`.

## Panel: Escritorio en vivo

La Web GUI muestra **Escritorio** en la barra lateral (`Desktop` en inglés) y una vista principal titulada **Escritorio en vivo** / **Live desktop**. El panel es bilingüe (sigue el idioma de DSH/navegador) y usa tokens del tema de DSH; no tiene assets externos.

Qué muestra:

- **Pill de estado** — En vivo / Pausado / Conectando… / Sin conexión (y **Error de autenticación** cuando el Host rechaza el token), una explicación corta de lo que significa, y los botones **Pausar escritorio** / **Reanudar escritorio** (`Pause desktop` / `Resume desktop`). Pausar además suelta el input retenido y aborta la acción en curso; después el botón pasa a **Reanudar escritorio**. Un error de autenticación sugiere recargar y, si sigue, reiniciar DSH (un Host viejo puede seguir sirviendo una versión anterior del plugin).
- **Vista previa** — un frame JPEG de la pantalla, actualizado cada `frameIntervalMs` (default 2 s), con placeholder antes del primer frame, una marca **Desactualizada** cuando se atrasa la actualización y tarjeta de error con el motivo (token rechazado, sin conexión, error del Host) si falla la captura.
- **Ventana activa** — app, título, workspace, id `0x…` y geometría de la ventana enfocada.
- **Última acción** — acción, detalle, ok/fallo y tiempo relativo.
- **Input** — acceso a `/dev/uinput` (`ready` / `sin acceso`) y estado del `ydotoold` privado (`running` / `stopped` / `unknown`), con un hint cuando falta algo o hace falta el script de setup.
- **Pantalla** — nombre y tamaño del monitor enfocado, y la cantidad/lista de monitores.
- **Historial de acciones** — las últimas 12 acciones, la más nueva primero, con ok/fallo y tiempo relativo.
- **Permisos de apps** — cada app conocida con su decisión (Permitir/Denegar), alcance (Sesión/Siempre), la ruta del ejecutable cuando se conoce, **Olvidar** para las permitidas, **Pedir de nuevo** para las denegadas y **Limpiar permisos** (con confirmación); una descripción corta de qué significa el consentimiento; y un aviso cuando está activo `appAccess: autonomous`, `approval: all` o `approval: none`.
- **Pie** — el stop solo frena la tool `desktop`; bash y los archivos siguen disponibles. Versión del plugin.

El panel usa el token inyectado en la página y las cuatro rutas autenticadas (`state`, `frame`, `control`, `permissions`); ver [HTTP del panel y token](#http-del-panel-y-token). El JSON de estado nunca incluye el texto tipeado ni el contenido del portapapeles.

## Errores

Toda falla que el modelo pueda accionar empieza con un código estable: `CODE: mensaje`. El mensaje explica la instancia; el código dice qué hacer.

| Código | Significado / próximo paso |
| --- | --- |
| `INVALID_ARGS` | Argumento con nombre, tipo o rango incorrecto (incluye `window_id` numérico o no hex). Corregí los argumentos; no se ejecutó nada. |
| `UNKNOWN_ACTION` | La `action` no es una de las 19. |
| `PAUSED` | La persona detuvo el plugin desde el panel. No reintentes; pedile que reanude. |
| `ABORTED` | La acción se canceló (señal del harness o stop). Se soltó el input retenido; reintentá solo si la persona lo pide. |
| `WINDOW_NOT_FOUND` | El selector no encontró nada (o no hay ventana activa para una acción por default, o no hay ventana de Blender para `blender_exec`). Corré `windows`. |
| `WINDOW_AMBIGUOUS` | Varias ventanas coinciden; el mensaje las lista. Pasá `window_id`. |
| `TARGET_REQUIRED` | `focus`, `close` o un `workspaces` de mover necesitan selector explícito. |
| `WINDOW_CHANGED` | La ventana se movió/redimensionó desde la captura, el foco no quedó, o el selector ahora resuelve a una app distinta de la que se consintió/aprobó. Sacá un `screenshot` nuevo y elegí el target de nuevo. |
| `FOREGROUND_CHANGED` | La ventana activa cambió desde la captura (sin selector). Sacá un `screenshot` nuevo. |
| `CAPTURE_REQUIRED` | No hay captura sin consumir en esta sesión. Llamá a `screenshot` primero. |
| `CAPTURE_STALE` | La captura es de otro target o de una geometría que cambió. Sacá un `screenshot` nuevo del target correcto. |
| `COORDINATES_OUT_OF_BOUNDS` | Un punto `space: "screen"` cae fuera de todos los monitores (el mensaje los lista), o Hyprland no informó monitores para validar. |
| `COORDINATES_OUTSIDE_TARGET` | El punto mapeado (o el puntero, para `scroll` sin `x`/`y`) cae fuera del rectángulo de la ventana objetivo; elegí la ventana que querés tocar y sacale una captura primero. Solo geométrico: no detecta overlays/popups sobre el rectángulo, y arrastrar por la barra de título o entre ventanas se rechaza a propósito. |
| `MODEL_DOES_NOT_SUPPORT_IMAGES` | El modelo configurado no acepta imágenes; no se pueden entregar capturas. Usá un modelo con visión o evitá las acciones de captura. |
| `SCREENSHOT_FAILED` | El servicio de adjuntos del Harness no está montado, Hyprland no informó monitores activos o falló el backend de captura; el mensaje dice cuál. |
| `UINPUT_PERMISSION` | Falta `/dev/uinput` o este usuario no lo puede leer/escribir. Corré el setup; mirá `status`. |
| `DAEMON_UNAVAILABLE` | Falta `ydotool`/`ydotoold`, es viejo, o `ydotoold` no pudo crear un socket que funcione. Instalá `ydotool >= 1.0` y revisá `/dev/uinput`. El socket privado es `$XDG_RUNTIME_DIR/dsh-desktop-ydotool.sock`; si `XDG_RUNTIME_DIR` no está definido, cae al directorio temporal del sistema (`$TMPDIR` o `/tmp`) con el mismo nombre. |
| `INPUT_UNAVAILABLE` | El backend de input no se puede usar para esta acción (p. ej. falta `wtype`). |
| `TYPE_FAILED` | `wtype` no pudo entregar el texto (layout, binario faltante, limitación de XWayland). |
| `CLIPBOARD_ERROR` | Falta `wl-copy`/`wl-paste`, falló o se colgó. |
| `LAUNCH_FAILED` | El compositor rechazó el comando (no existe, no es ejecutable, el dispatcher lo rechazó). |
| `CLOSE_FAILED` | No se pudo enfocar el target, el compositor se negó a cerrarlo, o seguía abierto a los 700 ms (p. ej. un diálogo de guardado). Capturá y respondé el diálogo o pedile a la persona. |
| `MOVE_FAILED` | Falló mover la ventana al workspace o la ventana no quedó en el workspace objetivo. |
| `BLENDER_TIMEOUT` | No llegó el archivo de resultado dentro de `blenderTimeoutMs` (default 15000 ms). La captura muestra la ventana; revisá foco, modales y la consola. |
| `BLENDER_ERROR` | El script lanzó una excepción o su archivo de resultado no se pudo leer; mirá `traceback`/`stderr`/`stdout` en el texto. |
| `APP_DENIED` | La persona denegó la app para esta sesión o permanentemente. No reintentes; el panel puede olvidar la denegación. |
| `APP_APPROVAL_UNAVAILABLE` | No se pudo resolver el consentimiento de la app: no hay canal de aprobación (sesión delegada/subagente, UI de aprobación no disponible) o Hyprland no se pudo consultar para identificar el target. Pedile al usuario/agente raíz, o usá `appAccess: "autonomous"`. Los problemas de target/argumentos devuelven `WINDOW_NOT_FOUND`/`WINDOW_AMBIGUOUS`/`TARGET_REQUIRED`/`INVALID_ARGS`. |
| `INTERNAL_ERROR` | Falla inesperada sin código específico (un backend lanzó un error, o falta un binario del sistema en `PATH` y la acción no es `screenshot`); el mensaje trae el detalle y avisa que el estado puede haber quedado a medias. |

## Límites honestos

- **Solo Hyprland.** Nada de X11, GNOME/KDE/Sway, macOS/Windows. `hyprctl` es la única fuente de ventanas, foco, monitores y workspaces; sin él el plugin no tiene backend. Las apps XWayland funcionan como ventanas de Hyprland (se capturan y reciben input), con las limitaciones conocidas de `wtype` para texto en XWayland.
- **Sin árbol de accesibilidad ni OCR.** No hay handles de elementos ni acciones semánticas; todo es coordenadas, geometría y teclas. `apps` es un agrupamiento de clases de ventana, no un catálogo de apps con identidad de lanzamiento.
- **Sin input en segundo plano.** Todo input es de sistema y va a la ventana enfocada o a lo que esté bajo el puntero. Observar (`status`, `windows`, `apps`, una captura) se puede sin foco; actuar enfoca el target explícitamente y lo verifica. Varias sesiones/subagentes comparten un escritorio y pueden intercalar acciones; el stop es global.
- **La captura de ventana es un rectángulo de pantalla.** Las ventanas tapadas muestran lo que está arriba. No hay captura aislada por portal/PipeWire.
- **El panel es una vista principal, no un overlay.** La vista previa, el historial y el control de pausa viven en **Escritorio**; el chat no tiene control de pausa ni vista previa. Para vigilar o pausar al agente, abrí la vista Escritorio (el agente, bash y los archivos siguen funcionando mientras está pausado). Con el panel abierto se captura un frame por tick de polling (2 s por defecto; el cache del frame es más corto que el tick efectivo, ~9–12 % de un núcleo de CPU para `grim`+`ffmpeg` a 800 px); los pedidos concurrentes y las pestañas extra comparten una sola captura en vuelo. El panel muestra la edad del frame en pantalla.
- **La contención de puntero es geométrica.** `COORDINATES_OUTSIDE_TARGET` valida el rectángulo de la ventana objetivo, no el z-order: barras, notificaciones, menús contextuales, diálogos o ventanas flotantes encima del target igual pueden recibir el input. Arrastrar una ventana por su barra de título o arrastrar entre ventanas se rechaza (el recorrido sale del target); usá acciones de manejo de ventanas o pedile a la persona.
- **Multi-monitor y escala son básicos.** Captura del monitor enfocado con `grim -o`, rectángulos de monitores para `space: "screen"` y rectángulos de ventana del layout; probado en un monitor a escala 1. La escala fraccionaria y los monitores rotados pueden hacer que `image`/`screen` no coincidan con lo que se ve. Verificá con `screenshot` antes de actuar.
- **El texto sigue el layout XKB.** `type` usa `wtype` (Unicode con su keymap; emoji/CJK dependen de la app y del layout; las apps XWayland pueden ignorar el texto del teclado virtual). `hotkey` usa keycodes y es independiente del layout. La página e2e en `test/e2e/` es el lugar para probar tu layout.
- **`blender_exec` es ejecución arbitraria de código, no un sandbox**, y depende de la consola de la ventana abierta de Blender (`Shift+F4`) y del keymap por defecto. Espera como máximo `blenderTimeoutMs` (default 15 s) el archivo de resultado. El `Escape` inicial cierra un menú abierto — y podría cerrar un diálogo. Guardar/cerrar el `.blend` depende del script; el plugin no protege el archivo. La skill genérica le dice al modelo que pregunte antes de guardar o cerrar.
- **Las capturas no se redactan y son durables.** Muestran lo que haya en pantalla, van al proveedor del modelo y quedan en los adjuntos de DSH. La vista previa del panel muestra la misma pantalla. No hay control de retención/redacción en el plugin.
- **La pausa no es un kill switch de todo el agente.** Pausa solo `desktop`; bash, archivos, web y subagentes siguen. La cancelación en curso mata procesos hijos y suelta input retenido, pero el input ya entregado no se puede deshacer.
- **La UI de aprobación está en el mismo escritorio.** El plugin no bloquea el input al diálogo de aprobación ni excluye la ventana de DSH de las capturas, y no puede impedir que una sesión paralela le haga clic. El control real es el botón de pausa + la observación humana, no solo el diálogo de aprobación.
- **`close` puede no cerrar.** Las apps con cambios sin guardar pueden mostrar un diálogo y quedar abiertas; a los 700 ms la acción falla con `CLOSE_FAILED`. `close` en `mutations` es autónoma (sujeta al consentimiento por app).
- **`launch` no es una API de spawn.** Pasa por el dispatcher exec del compositor con un charset restringido; los argumentos se permiten solo bajo aprobación, y lanzar no prueba que haya aparecido una ventana (usá `wait`/`windows`). Las terminales están excluidas de la allowlist default.
- **`appAccess` es por clase, no por binario.** Dos apps que comparten clase de Hyprland comparten la decisión de consentimiento; `/proc/<pid>/exe` es metadato para el panel, no parte de la clave.
- **DSH es developer preview.** El plugin usa `ctx.tools.register`, `tools/pre-execute`, `ctx.get('userQuestions')`, rutas de `webServer`, `webserver/index-inject` y slots/locale del módulo cliente. Cualquiera de esas APIs puede cambiar en una release de DSH; `engines.dsh` limita el rango declarado pero no garantiza la estabilidad de la API. `2.0.0` es la primera release pública.
- **La CI no puede probar el escritorio.** GitHub Actions corre tests unitarios/integración con fakes y chequeos de sintaxis/pack en `ubuntu-latest`; la captura real, el input y Blender se cubren con el smoke manual y el runbook e2e (`docs/E2E.md`). Una corrida de referencia del 2026-12-17 pasó 141 chequeos en vivo con 0 fallas sobre Hyprland 0.57.0 con Firefox, Blender 5.2.3 LTS y una segunda instancia de DSH (panel, consentimiento y aprobación; ver el runbook).
- **No probado:** multi-monitor, escala fraccionaria, rotaciones, distros que no sean Arch, versiones de Hyprland distintas de 0.57.0, versiones de Blender distintas de 5.2.3 LTS, otros layouts de teclado y apps que ignoran el teclado virtual. El runbook e2e es la forma de verificarlo en una sesión real.

## Troubleshooting

| Síntoma | Causa probable / arreglo |
| --- | --- |
| `UINPUT_PERMISSION` o el panel dice que falta input | `/dev/uinput` no existe o tu usuario no puede acceder. Corré `sudo ./setup/setup-uinput.sh`, después `./setup/setup-uinput.sh --check` y `desktop` `status`. Si usaste `--group`, cerrá sesión y volvé a entrar. En contenedores/WSL el dispositivo puede no existir. |
| `DAEMON_UNAVAILABLE` | Falta `ydotool`/`ydotoold` o son anteriores a 1.0; o `ydotoold` no puede abrir `/dev/uinput`. Instalá `ydotool` 1.0.4+ y arreglá el acceso a uinput. El plugin arranca su propio `ydotoold` con un socket privado en `$XDG_RUNTIME_DIR` (fallback: `$TMPDIR`/`/tmp` como `dsh-desktop-ydotool.sock` si `XDG_RUNTIME_DIR` no está definido) y limpia solo su propio socket al cerrar. |
| `CAPTURE_REQUIRED` / `CAPTURE_STALE` / `FOREGROUND_CHANGED` / `WINDOW_CHANGED` | La captura falta, se consumió o quedó vieja, o el target ahora resuelve a una app distinta de la que se consintió/aprobó. Sacá un `screenshot` nuevo; no reutilices coordenadas después de cambios de foco/workspace/movimiento/resize, y elegí el target de nuevo si cambió la app. |
| `WINDOW_NOT_FOUND` / `WINDOW_AMBIGUOUS` | Selector equivocado o varios matches. Corré `windows` (o `apps`) y pasá `window_id`. Acordate de que `window_id` es el string `0x…`, no un número. |
| `APP_DENIED` / `APP_APPROVAL_UNAVAILABLE` | La app fue denegada para la sesión o permanentemente, o no hay canal de aprobación (subagente/sesión delegada). La persona puede olvidar la denegación en el panel; el agente puede pedirle al agente raíz/usuario, o configurás `appAccess: "autonomous"` (aceptando el riesgo). |
| `PAUSED` | El stop está puesto en el panel. El agente no puede reanudar; pedile a la persona que pulse Reanudar. |
| `screenshot` falla / error de `grim` | No es una sesión Wayland/Hyprland, falta `grim` o no hay screencopy. Revisá `WAYLAND_DISPLAY`, `HYPRLAND_INSTANCE_SIGNATURE`, `grim --version`. |
| Falta `ffmpeg` / error de captura | Instalá `ffmpeg`; el plugin convierte PNG a JPEG con él. |
| `wtype` falla / `TYPE_FAILED` | Falta `wtype`, o la app ignora el teclado virtual (algunas XWayland). Probá otro target; preferí `hotkey`/`key` cuando se pueda. |
| `clipboard` falla | Falta `wl-copy`/`wl-paste` o no hay data-control de Wayland; instalá `wl-clipboard`. |
| `launch` dice que no puede correr un comando | El comando tiene un carácter fuera de `A-Za-z0-9._+-/ `, está vacío, o el compositor lo rechazó. Usá un nombre pelado de la allowlist para autonomía; lo que tenga argumentos/rutas necesita aprobación. |
| `LAUNCH_FAILED` | `hyprctl dispatch` rechazó el exec (binario inexistente/no ejecutable, o el `PATH` del compositor difiere del de la shell). Probá la ruta absoluta bajo aprobación; mirá `status`. |
| `BLENDER_TIMEOUT` | Blender sin foco, un modal/menú que quedó abierto tras `Escape`, o la consola no se abrió. Capturá la ventana, cerrá diálogos, asegurate de que haya una sola ventana de Blender (o pasá `window_id`); la espera es `blenderTimeoutMs` (default 15000 ms). |
| `BLENDER_ERROR` | El script lanzó una excepción: mirá `traceback`, `stderr`, `stdout` en el texto del resultado. |
| `CLOSE_FAILED` | La app está mostrando un diálogo de guardado/confirmación o se niega a cerrar; el plugin espera 700 ms. Respondé el diálogo (o pedile a la persona) y reintentá con selector. |
| `MODEL_DOES_NOT_SUPPORT_IMAGES` | El modelo configurado en DSH no tiene entrada de imágenes; usá un modelo con visión como `deepseek-flash` o evitá las capturas. |
| `SCREENSHOT_FAILED` | El servicio de adjuntos del Harness no está disponible en este perfil; las capturas no se pueden adjuntar. |
| El panel dice "sin token" / error de captura | La página se cargó antes de que el plugin (re)cargara o el plugin está reiniciándose: recargá la Web GUI. El token es por proceso del Host y se inyecta en el index. |
| El plugin no aparece después de instalar | Reiniciá `dsh web`; mirá la página de Plugins; verificá el perfil (`dsh plugin --profile <p> why dsh-desktop-hyprland`); asegurate de que el plugin esté en `dsh.profile.bundles` (el instalador lo agrega para paquetes con `dsh.bundle`). |
| `incompatible-version` al instalar | DSH está fuera de `>=0.3.0-rc.2 <0.4.0`. Actualizá DSH; la excepción de versión exacta existe pero no se recomienda. |
| `dsh plugin` falla con "pnpm was not found" | Instalá pnpm y ponelo en `PATH`. |
| La tarjeta del plugin no tiene ícono o tiene mal título | `locale/en.json` y `locale/es.json` dan título/descripción; `icon.svg` es el ícono. Reiniciá DSH después de actualizar. |
| La skill no aparece para el agente | En 2.0.0 el plugin no registra la skill dinámicamente: viaja como `skill/SKILL.md` (`desktop-control`). Copiala o enlazala en `$DSH_HOME/skills/desktop-control/` y abrí una sesión nueva. |
| El archivo de permisos crece / una denegación quedó vieja | El panel puede olvidar una app o resetear todos los permisos. El archivo es `$DSH_HOME/storages/dsh-desktop-permissions.json` (0600). |

## Desarrollo y tests

```
index.js                 entrada del plugin: tool, hook de aprobación, rutas web, token global
src/
  tool.js                la tool `desktop`: schema de args, acciones, resultados
  approval.js            hook de aprobación + consentimiento por app (tools/pre-execute)
  pending-consent.js     claves de app permitidas por el hook, re-chequeadas contra el target resuelto
  permissions.js         grants de app de sesión/persistentes
  launch.js              política de launch (allowlist pelada + resolución por PATH)
  windows.js             selectores y resolución de targets
  geometry.js            mapeo de coordenadas image/screen/window, límites
  capture.js             orquestación de captura de pantalla/ventana
  grim.js, jpeg.js       captura PNG y conversión a JPEG
  hypr.js                wrapper de hyprctl (ventanas, monitores, workspaces, dispatch)
  input.js               puntero/teclas/portapapeles (ydotool, wtype, wl-clipboard)
  proc.js                subprocesos con argv fijo, timeout y abort
  errors.js              códigos de error estables y helpers de señales
  state.js               stop, token, historial, capturas por sesión, caché de frames
  routes.js              rutas HTTP del panel
  config.js              defaults y normalización de config
client/index.js          panel Escritorio en vivo (módulo del Web GUI)
setup/setup-uinput.sh    setup de /dev/uinput con check y uninstall
skill/SKILL.md           skill genérica `desktop-control` para el modelo
test/                    tests headless (node:test, sin dependencias)
test/e2e/                harness e2e manual (página + servidor local)
scripts/smoke.mjs        probe de solo lectura para una sesión Hyprland real
docs/                    arquitectura, modelo de seguridad, privacidad, runbook e2e
```

El plugin **no** tiene dependencias npm ni paso de build: ESM plano, solo builtins de Node. Mantenelo así.

```sh
# Suite headless unit/integración (sin Hyprland, sin red, sin GUI)
npm test

# Chequeo de sintaxis (index.js, client/index.js, src/*.js; el CI además revisa tests y e2e)
npm run check
find . -name node_modules -prune -o \( -name '*.js' -o -name '*.mjs' \) -print0 | xargs -0 -n1 node --check

# Contenido del paquete (lo que van a llevar npm/git)
npm pack --dry-run

# Smoke de solo lectura contra una sesión Hyprland real: lista ventanas y el
# monitor enfocado, saca una captura real a memoria (no escribe nada a disco)
# e informa el estado del input. No inyecta input.
node scripts/smoke.mjs
```

Los tests con fakes cubren config, estado, timeouts/aborts de procesos, geometría, resolución de ventanas, aprobación y consentimiento por app, rutas HTTP con un servidor local real, argv de input, captura, las acciones de la tool (args, targets, ciclo de captura, coordenadas, errores, bypass de launch, wrapper de Blender, workspaces, close/focus, portapapeles) y el wiring del plugin. `npm test` corre `node --test test/*.test.mjs` (120 tests, todos pasando el 2026-12-17); la CI (`.github/workflows/ci.yml`) lo corre en `ubuntu-latest` con Node 22 y 24, más los chequeos de sintaxis y pack. La CI no puede probar captura real, input ni Blender: para eso está el harness e2e; la corrida de referencia del 2026-12-17 pasó 141 chequeos en vivo con 0 fallas: 83 escenarios en la página de prueba de Firefox, 32 chequeos extra de input/portapapeles/workspaces y 26 chequeos HTTP con captura, input y la tool reales; una segunda instancia de DSH 0.3.0-rc.2 con el mismo perfil verificó el panel, Pausar/Reanudar, el diálogo real de consentimiento y el de aprobación de la tool (ver `docs/E2E.md`).

Las pruebas e2e reales de input (click, drag, scroll, type, teclas, hotkey, focus/close, workspaces, permisos, stop) usan una página y un servidor local bajo `test/e2e/`: ver **[docs/E2E.md](docs/E2E.md)** y `test/e2e/README.md`. Corre solo en una sesión Hyprland real con el plugin habilitado y una persona mirando; nunca corre en CI.

Contribuciones: leé [CONTRIBUTING.md](CONTRIBUTING.md). Temas de seguridad: [SECURITY.md](SECURITY.md) (usá GitHub Security Advisories; no hay email personal). Más docs: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md), [docs/PRIVACY.md](docs/PRIVACY.md), [docs/E2E.md](docs/E2E.md), [CHANGELOG.md](CHANGELOG.md).

## Licencia

[MIT](LICENSE). DeepSeek Harness y DeepSeek son marcas de sus respectivos dueños; este es un plugin comunitario, no un proyecto oficial de DeepSeek.
