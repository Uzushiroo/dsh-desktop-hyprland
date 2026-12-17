# Harness e2e de input — `dsh-desktop-hyprland`

Página web local + servidor HTTP para verificar **input real** del plugin `desktop`
(click, doble clic, clic derecho, drag, scroll, type, key, hotkey, move/hover,
foco) **por eventos**, no por capturas. La página registra lo que le llega y lo
manda al servidor; el servidor lo guarda en memoria (para `GET /events`) y en un
JSONL (`--out`).

- Sin dependencias npm (Node >= 20, ESM, `node:http`/`node:fs`).
- Sin recursos externos en la página (CSS/JS inline, fuente del sistema, tema claro).
- El servidor escucha en `127.0.0.1` por defecto; no expone CORS.
- La página **no inyecta input**: solo escucha eventos del navegador.

Archivos:

| archivo | qué es |
| --- | --- |
| `server.mjs` | servidor HTTP: sirve `public/index.html`, recibe eventos y los escribe como JSONL |
| `public/index.html` | página de pruebas autocontenida (controles, rejilla, estado en vivo, últimos eventos) |
| `README.md` | este runbook |
| `.out/` | generado en tiempo de ejecución (JSONL, logs, perfiles); está en `.gitignore` |

---

## 1. Levantar el servidor

Desde la raíz del plugin (el directorio que contiene su `package.json`):

```sh
cd <plugin-dir>
node test/e2e/server.mjs --port 8791
# o, con archivo explícito (relativo al cwd):
node test/e2e/server.mjs --port 8791 --out test/e2e/.out/events.jsonl
```

Salida esperada por stdout:

```text
e2e harness · dsh-desktop
  URL      http://127.0.0.1:8791/
  página   <plugin-dir>/test/e2e/public/index.html
  rutas    POST /event · GET /events · POST /reset
  JSONL    <plugin-dir>/test/e2e/.out/events.jsonl (truncado al arrancar)
  cierre   Ctrl-C / SIGTERM
```

Opciones:

| opción | default | qué hace |
| --- | --- | --- |
| `-p`, `--port <n>` | `8791` | puerto TCP `0..65535`; `0` = lo elige el sistema (se imprime el real) |
| `--host <addr>` | `127.0.0.1` | interfaz de escucha; fuera de loopback avisa por stdout |
| `-o`, `--out <path>` | `test/e2e/.out/events.jsonl` (resuelto junto a `server.mjs`) | JSONL de eventos; si lo pasás, relativo al cwd; se crea el directorio |
| `-v`, `--verbose` | apagado | loguea cada evento recibido (`[#seq] type → target`) |
| `-h`, `--help` | — | ayuda y sale 0 |

Notas de comportamiento:

- **Al arrancar trunca el archivo `--out`**: cada corrida empieza limpia y
  `GET /events` coincide con el JSONL.
- `Ctrl-C` / `SIGTERM` cierra limpio: corta keep-alive, imprime
  `e2e harness: cierre limpio · N evento(s) en <archivo>` y sale 0.
- Si el puerto está ocupado: `error: 127.0.0.1:8791 ya está en uso…` y sale 1.
- `--port abc` / opción desconocida: error + ayuda y sale 2.

### Rutas HTTP

| método y ruta | qué hace |
| --- | --- |
| `GET /` (y `/index.html`) | sirve `public/index.html` (también `HEAD`), `Cache-Control: no-store` |
| `POST /event` | body JSON objeto con `type` string; el servidor agrega `seq` y `recv`, lo escribe como línea JSONL y lo suma a la lista. Responde `{ok:true,seq,count}` |
| `GET /events` | devuelve la lista JSON de eventos (array), con header `X-Event-Count` (también `HEAD`) |
| `POST /reset` | vacía la lista, trunca el archivo y reinicia `seq` en 1. Responde `{ok:true,cleared}`; loguea `reset: N evento(s) borrado(s)` |
| `GET /favicon.ico` | `204` (evita ruido de logs) |
| otra ruta | `404` JSON |
| método incorrecto | `405` + `Allow` |

Errores de `POST /event`:

- `400 {"error":"invalid_json"}` — body no JSON.
- `400 {"error":"event_must_be_object"}` — array, `null`, número, etc.
- `400 {"error":"event_type_required"}` — falta `type` string no vacío.
- `413 {"error":"payload_too_large","maxBytes":262144}` — body > 256 KiB.
- `500 {"error":"write_failed",…}` — no se pudo escribir el JSONL.

Ejemplos con `curl`:

```sh
# lista cruda
curl -s http://127.0.0.1:8791/events | jq .

# resumen legible de una corrida
curl -s http://127.0.0.1:8791/events | jq -r '
  .[] | "\(.seq) \(.type) \(.target // "-") @\(.clientX // "-"),\(.clientY // "-") btn=\(.button // "-") buttons=\(.buttons // "-") d=\(.detail // "-")"'

# solo clicks / botones
curl -s http://127.0.0.1:8791/events | jq -c '
  .[] | select(.type=="click" or .type=="dblclick" or .type=="contextmenu" or .type=="mousedown" or .type=="mouseup")
  | {seq,type,target,button,buttons,detail,clientX,clientY,prevented}'

# rueda y scroll
curl -s http://127.0.0.1:8791/events | jq -c '
  .[] | select(.type=="wheel" or .type=="scroll") | {seq,type,target,deltaX,deltaY,deltaMode,scrollTop,scrollLeft}'

# teclado / input / foco
curl -s http://127.0.0.1:8791/events | jq -r '
  .[] | select(.type=="keydown" or .type=="keyup") | "\(.seq) \(.type) key=\(.key) code=\(.code) ctrl=\(.ctrlKey) alt=\(.altKey) shift=\(.shiftKey) target=\(.target)"'
curl -s http://127.0.0.1:8791/events | jq -r '
  .[] | select(.type=="input") | "\(.seq) \(.target) [\(.codePoints) cp] \(.value | @json) \(.inputType)"'
curl -s http://127.0.0.1:8791/events | jq -c '
  .[] | select(.type=="focus" or .type=="blur" or .type=="winfocus" or .type=="winblur") | {seq,type,target,related,hasFocus}'

# geometría que midió la página (fuente de verdad si algo se movió)
curl -s http://127.0.0.1:8791/events | jq '
  .[] | select(.type=="ready") | {metrics, elements: (.elements | with_entries(.value |= {x,y,w,h,cx,cy}))}'

# reset entre escenarios
curl -s -X POST http://127.0.0.1:8791/reset

# tail del JSONL en vivo
tail -f test/e2e/.out/events.jsonl | jq -c '{seq,type,target,key,deltaY,value}'
```

> Los eventos viajan de la página al servidor por `fetch` en cola secuencial
> (el orden de `/events` es el orden local). Esperá **~200–500 ms** después de
> una acción antes de consultar; el panel de la página muestra `cola 0 ·
> perdidos 0 · servidor OK` cuando ya drenó. Si recargás el servidor, se pierde
> la cola que quedara en vuelo.

---

## 2. Abrir la página en Firefox

URL sugerida (con el server arriba):

```text
http://127.0.0.1:8791/
```

Con el plugin `desktop` (v2):

- `launch "firefox --new-window http://127.0.0.1:8791/"` (si el `launch` con
  argumentos pide aprobación, aprobala), o abrí una ventana/pestaña y navegá a
  la URL con `Ctrl+L` → pegá → `Enter`.
- Confirmá la ventana con `windows` (el título es `E2E input harness · dsh-desktop`)
  y enfocala con `focus`.
- **Maximizá la ventana o dejá al menos un viewport de 1024×664** (el stage de
  la página es de 1024×664 y está pegado arriba a la izquierda). Con 1366×768
  de ventana el viewport útil medido fue 1366×682: alcanza.
- **Zoom 100 %** (`Ctrl+0`). El header avisa si algo no cierra:
  - `OJO: viewport W×H < 1024×664` → agrandá la ventana.
  - `OJO: la ventana no tiene foco` → hacé clic en la página; sin foco de
    ventana Firefox no manda teclado ni `focus`/`blur`.
  - `OJO: dpr N ≠ 1` → puede ser zoom (poné `Ctrl+0`) o escala del monitor; si
    es escala, las coords CSS siguen siendo 1:1 con los px lógicos de Hyprland,
    pero confirmalo con la calibración de G1.
- Si el viewport tiene scroll (ventana chica), no lo uses: las coordenadas de
  este README y las de `ready.elements` son relativas al viewport; scrollear
  la página mueve todo.

Al cargar, la página manda un evento `ready` con `metrics` y `elements` medidos
(`getBoundingClientRect`). Es la primera cosa a mirar:

```sh
curl -s http://127.0.0.1:8791/events | jq '.[] | select(.type=="ready") | .metrics'
```

Campos de `metrics`:

- `innerWidth`, `innerHeight`: viewport CSS (área de contenido, sin tabs/barra).
- `outerWidth`, `outerHeight`, `outerValid`: ventana completa según Firefox.
  En Wayland/headless puede venir en 0; entonces `outerValid:false` y
  `chromeWidth`/`chromeHeight` son `null`.
- `chromeWidth`, `chromeHeight`: `outer - inner` cuando `outerValid` (en la
  prueba: `0 × 86`, o sea barra de pestañas + URL arriba y nada a los costados).
- `devicePixelRatio`, `screenX`, `screenY` (en Wayland `screenX/Y` suele ser
  0/inútil), `scrollX`, `scrollY`, `hasFocus`, `viewportFit`, `stage`.

El panel **Estado en vivo** y el de **Últimos eventos** de la página muestran
lo mismo para que una captura sirva de confirmación visual; la fuente de verdad
es `GET /events`.

---

## 3. Coordenadas y medidas

Todas las coordenadas de abajo son **px CSS del viewport**, que es exactamente
lo que la página reporta en `clientX`/`clientY`. El stage mide **1024×664** y
está en **(0, 0)** del viewport (el resto del viewport, si la ventana es más
grande, es fondo gris y los clicks ahí dan `target:"body"`).

### Tabla de elementos

| elemento | id | rect `x, y, w×h` | centro (para click) | qué probar |
| --- | --- | --- | --- | --- |
| stage | `stage` | `0, 0, 1024×664` | — | fondo; click en zona vacía p. ej. `(700, 650)` |
| input de texto | `text-input` | `20, 90, 600×42` | **(320, 111)** | foco, `type`, `key` |
| textarea | `textarea` | `20, 160, 320×88` | **(180, 204)** | `type` con `\n`, `-` inicial |
| botón clic | `click-button` | `356, 160, 126×42` | **(419, 181)** | click simple (contador) |
| botón doble/der | `dbl-button` | `490, 160, 130×42` | **(555, 181)** | doble clic y clic derecho |
| hover | `hover-target` | `356, 210, 264×38` | **(488, 229)** | `move`/hover (se pone verde) |
| área con scroll | `scroll-area` | `20, 286, 320×168` | **(180, 370)** | `wheel` (rueda acá) |
| caja de arrastre | `drag-box` | `356, 286, 264×168` | **(488, 370)** | `drag` (mousedown acá) |
| rejilla | `grid` | `20, 488, 600×152` | — | 8 celdas de 144×72 (abajo) |
| panel estado | `state` | `640, 68, 364×264` | — | solo lectura |
| panel eventos | `events` | `640, 340, 364×300` | — | solo lectura |

### Rejilla `#grid` (celdas de 144×72, gap 8)

Cada celda imprime en pantalla su **centro**; clickear el centro debe reportar
ese `clientX/clientY` y `target` = id de la celda.

| celda | id | rect `x, y` | centro |
| --- | --- | --- | --- |
| G1 | `grid-g1` | `20, 488` | **(92, 524)** |
| G2 | `grid-g2` | `172, 488` | **(244, 524)** |
| G3 | `grid-g3` | `324, 488` | **(396, 524)** |
| G4 | `grid-g4` | `476, 488` | **(548, 524)** |
| G5 | `grid-g5` | `20, 568` | **(92, 604)** |
| G6 | `grid-g6` | `172, 568` | **(244, 604)** |
| G7 | `grid-g7` | `324, 568` | **(396, 604)** |
| G8 | `grid-g8` | `476, 568` | **(548, 604)** |

Límites de las celdas (por si querés pegarle a una esquina): columnas
`20–164`, `172–316`, `324–468`, `476–620`; fila 1 `y 488–560`, fila 2
`y 568–640`. Los huecos entre celdas son `grid` (no celda).

### De px de página a px de pantalla

Los eventos son de página (`clientX/Y`); el plugin mueve el puntero en px
lógicos de pantalla. Con la geometría de la ventana (`desktop` → `windows`,
`{x, y, width, height}`) y `ready.metrics`:

```text
origen del viewport en pantalla ≈
  vx = win.x + (outerWidth - innerWidth) / 2      # normalmente 0
  vy = win.y + (outerHeight - innerHeight)       # chrome superior (tabs + URL)

pantalla = (vx + pageX, vy + pageY)
```

Si `outer` viene `n/d` o la ventana tiene CSD raro, **calibrá con la rejilla**;
es el método que no falla:

1. `screenshot` para ver la página y ubicar el stage.
2. `click` en el centro aproximado de **G1**.
3. Mirá el `click` en `/events`: debe traer `target:"grid-g1"`,
   `clientX:92`, `clientY:524`. Si trae `clientX = 92 + dx`, `clientY = 524 + dy`,
   el origen real del viewport es `(screenX_click - 92, screenY_click - 524)`:
   usalo para todos los targets. Con 1–2 px de error es aceptable: cada celda
   mide 72 px de alto, hay margen.
4. `POST /reset` y a probar.

Ejemplo ilustrativo (números redondos): ventana maximizada en 1920×1080 →
`windows` da `x=0, y=0, width=1920, height=1080` y `ready` da `inner 1920×990`,
`outer 1920×1080` (`chrome 0×90`): origen `(0, 90)`; `click-button` en pantalla
es `(0+419, 90+181) = (419, 271)`. Si el mapeo no cierra, calibrá con G1.

> `space` del plugin: con `space:"screen"` pasás el resultado de la fórmula;
> con `space:"image"` sacás `ix, iy` de la captura y aplicás
> `screenX = capture.x + ix * (capture.width / capture.imageWidth)` (y análogo Y)
> antes de restar el origen del viewport. Lo que importa es que el click
> reporte el `clientX/clientY` esperado.

---

## 4. Qué registra la página

Campos comunes que agrega la página: `type`, `t` (ms desde que cargó la página),
`ts` (epoch ms). El servidor agrega `seq` (1.., se reinicia con `POST /reset`) y
`recv` (ISO UTC). `target` = id del elemento (o tag en minúscula si no tiene
id); los hijos decorativos tienen `pointer-events:none`, así que los targets
son los controles.

| type | campos propios | cuándo se emite |
| --- | --- | --- |
| `ready` | `href`, `metrics`, `elements` | al cargar (una vez; `metrics` como arriba; `elements` = `{id:{x,y,w,h,cx,cy}}` de stage, controles, celdas, paneles) |
| `resize` | `href`, `metrics`, `elements` | al cambiar el tamaño del viewport (debounce 150 ms) |
| `click` | `target`, `button`, `buttons`, `detail`, `clientX`, `clientY` | cada `click` (izquierdo; el doble clic también emite dos `click` con `detail` 1 y 2) |
| `dblclick` | `target`, `button`, `buttons`, `detail`, `clientX`, `clientY` | doble clic sobre `#dbl-button` o cualquier lado |
| `contextmenu` | `target`, `button`, `buttons`, `detail`, `prevented:true`, `clientX`, `clientY` | clic derecho; la página hace `preventDefault()` → **no aparece menú contextual** |
| `mousedown` | `target`, `button`, `buttons`, `detail`, `clientX`, `clientY` | apretar botón |
| `mouseup` | `target`, `button`, `buttons`, `detail`, `clientX`, `clientY` | soltar botón |
| `mousemove` | `target`, `buttons`, `clientX`, `clientY` | ver reglas abajo (no todos) |
| `mouseover` | `target`, `buttons`, `clientX`, `clientY` | al pasar a un control con `data-hover` (inputs, botones, `#hover-target`, `#scroll-area`, `#drag-box`, celdas); solo en el cambio de control |
| `wheel` | `target`, `deltaX`, `deltaY`, `deltaMode`, `shiftKey`, `ctrlKey`, `clientX`, `clientY` | rueda; dentro de `#scroll-area` hace scroll nativo; **fuera se hace `preventDefault`** (no scrollea la página) y `ctrl+rueda` también se bloquea |
| `scroll` | `target:"scroll-area"`, `scrollTop`, `scrollLeft`, `scrollHeight`, `scrollWidth`, `clientHeight`, `clientWidth` | al scrollear `#scroll-area` (debounce 80 ms; queda el valor final) |
| `keydown` | `target`, `key`, `code`, `ctrlKey`, `altKey`, `shiftKey`, `metaKey`, `repeat`, `location` | tecla abajo |
| `keyup` | ídem | tecla arriba (el `target` puede ser otro si la tecla movió el foco, p. ej. `Tab`) |
| `input` | `target`, `value` (valor completo), `inputType`, `length` (UTF-16), `codePoints` | cada cambio de `#text-input`/`#textarea` (un evento por carácter pegado/tipeado; no inunda) |
| `focus` | `target`, `related` (id anterior o `null`) | `focusin` (burbujea) |
| `blur` | `target`, `related` (id siguiente o `null`) | `focusout` (burbujea) |
| `winfocus` | `hasFocus:true` | la ventana gana foco |
| `winblur` | `hasFocus:false` | la ventana pierde foco |

Reglas de `mousemove` (para no inundar, pero no perder el destino):

- Se emite si el movimiento acumulado desde el último emitido supera:
  **25 px** en hover normal, **12 px** sobre `#drag-box`, **10 px** con algún
  botón apretado (drag).
- Siempre queda un *trailing* de 90 ms: si el puntero frena antes de cruzar el
  umbral, se emite el punto final. Un `move` corto a un destino igual queda
  registrado.
- Un `mousemove` pendiente se cancela al `mousedown`/`mouseup`: no hay
  `mousemove` con `buttons=1` después del `mouseup`.
- El primer movimiento de la página siempre se emite.

Chatarra de estados en el panel **Estado en vivo**:

- `clics`: clicks sobre `#click-button` · `dobles`: `dblclick` sobre `#dbl-button` ·
  `der`: `contextmenu` sobre `#dbl-button` · `grid`: clicks sobre celdas `#grid-gN`.
- `teclas`: cantidad de `keydown` · `wheel`: cantidad de `wheel` · `ΣΔY`: suma
  de `deltaY`.
- `foco`: id del elemento enfocado (se actualiza con `focusin`/`focusout`).
- `ratón`: `liberado` (normal) · `APRETADO btn=0` (hay `mousedown` sin
  `mouseup`) · `sin mouseup (move buttons=0)` (se movió con `buttons=0` estando
  apretado; típico de soltar fuera de la página). Es la señal visual de botón
  pegado.
- `scroll top/left`: posición actual de `#scroll-area` (arranca en
  **top=200, left=100**).
- `hover`: entradas (`mouseenter`) a `#hover-target`.
- `drag`: último arrastre `(inicio)→(fin) · N mov · en curso|soltado`; la caja
  también muestra `inicio (…) → fin (…) · N mov · up en <target>`.
- `red`: `enviados / cola / perdidos / servidor OK|ERROR|—`.
- El panel **Últimos eventos** muestra los últimos 10 (más nuevo arriba); el
  `#N` es un contador local de la página, **no** el `seq` del servidor. Después
  de `POST /reset`, el `seq` vuelve a 1 pero la página sigue contando.

`POST /reset` solo limpia eventos/archivo del servidor; **no** reinicia los
contadores ni los inputs de la página. Para empezar de cero la página: recargala
(`F5`, o cerrá y reabrí la pestaña); al recargar se fija `scrollTop=200/left=100`
y se emite un `ready` nuevo. El `scroll` inicial no se emite como evento.

---

## 5. Checklist de escenarios

Cada escenario: `POST /reset` al empezar (opcional), acción con `desktop`,
esperar ~300–500 ms, leer `/events`. La página arranca con `scrollTop=200`,
`scrollLeft=100`, inputs vacíos y contadores en 0.

### 0. Pre-vuelo

- `GET /events` tiene un `ready` con `metrics` (`inner`, `outer`, `dpr`,
  `hasFocus`, `viewportFit`) y `elements`. Anotá `inner` y `outer`.
- Header sin `OJO:` (si dice "la ventana no tiene foco", hacé clic en la página;
  si dice viewport chico, agrandá; si dice dpr≠1, `Ctrl+0`).
- Calibrá con **G1**: click en `(92, 524)` del viewport → `click` con
  `target:"grid-g1"`, `clientX:92`, `clientY:524` (±1–2 px).

### 1. Click simple (`click-button`: 419, 181)

Acción: `click` en `(419, 181)`.

Esperado en `/events` (en orden):

```text
mouseover  target=click-button @419,181
mousemove  target=click-button buttons=0 @419,181
mousedown  target=click-button button=0 buttons=1 detail=1 @419,181
mouseup    target=click-button button=0 buttons=0 detail=1 @419,181
click      target=click-button button=0 detail=1 @419,181
```

En una ventana enfocada aparece además `focus` (target `click-button`) entre
`mousedown` y `mouseup`; si la ventana recién gana foco, un `winfocus` antes.
El `mousemove`/`mouseover` previo es esperable: el plugin mueve el puntero antes
de clickear.

Panel: `clics 1` · botón `Clic · 1` · `ratón: liberado`.

### 2. Doble clic (`dbl-button`: 555, 181)

Acción: `click` con `count: 2` (o dos clicks rápidos) en `(555, 181)`.

Esperado: `click` con `detail:1` y `click` con `detail:2`, más un `dblclick`
con `detail:2`, `button:0`, `target:"dbl-button"`, `@555,181`; dos pares
`mousedown`/`mouseup` (ambos `mouseup` con `buttons:0`).

Panel: `dobles 1` · botón `Doble 1`.

### 3. Clic derecho (`dbl-button`: 555, 181)

Acción: `click` con `button: "right"` en `(555, 181)`.

Esperado:

```text
mousedown   target=dbl-button button=2 buttons=2 detail=1 @555,181
contextmenu target=dbl-button button=2 prevented=true @555,181
mouseup     target=dbl-button button=2 buttons=0 @555,181
```

No hay `click` (el botón derecho no dispara `click`), la URL no cambia y en la
captura **no aparece menú contextual** (se hace `preventDefault`). Panel:
`der 1` · botón `Der 1` · `ratón: liberado`.

### 4. Drag con mouseup (`drag-box` 488,370 → `grid-g4` 548,524)

Acción: `drag` con `from (488, 370)` a `to (548, 524)`, `duration_ms` ~350,
botón izquierdo.

Esperado:

- Exactamente **1 `mousedown`**: `target:"drag-box"`, `button:0`,
  `buttons:1`, `detail:1`, `@488,370`.
- Varios `mousemove` con `buttons:1` (el plugin manda ~12 pasos; la página
  emite los que superan 10 px y el final): el `target` pasa de `drag-box` a
  `stage` a `grid-g4`; coordenadas entre `(488,370)` y `(548,524)`.
- `mouseover` de `grid-g4` al entrar en la celda.
- Exactamente **1 `mouseup`**: `target:"grid-g4"`, `button:0`, `buttons:0`,
  `@548,524`.
- Puede aparecer un `click` con `target:"stage"` `@548,524`: es el click de
  ancestro común que genera el navegador cuando `mousedown` y `mouseup` caen en
  elementos distintos; es normal y **no** cuenta en `clics` (solo cuenta
  `click-button`).
- **Ningún** `mousemove` con `buttons:1` después del `mouseup`.
- **No** debe haber un `mousedown`/`mouseup` extra al final (el bug viejo de
  soltar con `0xC0`, que era un click down+up).

Panel: `ratón: liberado`; `drag: (488,370)→(548,524) · N mov · soltado`;
`drag-readout` con `up en grid-g4`; `clics` no subió.

Después, **click posterior** en `(419, 181)`: debe llegar el `click` de
`click-button` y `clics` pasar a 2 (si el botón hubiera quedado apretado, el
`mouseup` no llega o el estado queda `APRETADO`). Señales de falla:

- `ratón: APRETADO btn=0` tras el drag → no se soltó (falta `mouseup` o el up
  no llegó al compositor).
- 2 `mousedown` + 2 `mouseup` → up implementado como click (regresión).
- Un `mousemove` con `buttons:1` después del `mouseup` → movimiento residual.

### 5. Scroll (`scroll-area`: 180, 370)

Acción: `scroll` con `x=180, y=370` (el plugin mueve el puntero ahí; verás
`mousemove`/`mouseover` antes) y `dy` positivo; después `dy` negativo;
después `dx` positivo y negativo.

Esperado en `/events`:

- `wheel`: `target:"scroll-area"`, `deltaX:0`, `deltaY:<signo>`,
  `deltaMode`, `@180,370`.
- `scroll` (debounce 80 ms) con `scrollTop`/`scrollLeft` finales;
  `scrollHeight:816`, `clientHeight:152`, `scrollWidth:634`, `clientWidth:304`
  (en Firefox 1366×682; puede variar ±1–2 px con la barra de scroll).
- Empieza en `top=200`, `left=100`.

Mapeo de signo (lo importante para resolver F20):

- En la página, **`deltaY > 0` = contenido baja = `scrollTop` aumenta**;
  `deltaY < 0` = contenido sube = `scrollTop` disminuye.
- `dy > 0` del plugin debería dar `deltaY > 0` (p. ej. +120 → `scrollTop`
  200→320) y `dy < 0` al revés (320→200). Si `dy:+3` produce `deltaY < 0` y
  `scrollTop` baja, el signo del plugin está invertido respecto de la doc.
- Con `dx > 0` se mueve `scrollLeft` (100→180 con +80) y `dx < 0` al revés.
- `deltaMode`: 0 = píxeles, 1 = líneas. Con rueda discreta Firefox puede
  reportar otro `deltaMode`/magnitud que en la prueba headless (±120, modo 0);
  lo que no cambia es el signo y la dirección de `scrollTop`.
- Rueda **fuera** de `#scroll-area` (p. ej. `(700, 650)` sobre el stage):
  `wheel` con `target:"stage"`, y **no** hay `scroll` ni se mueve la página
  (`scrollY` sigue 0). `ctrl+rueda` se bloquea (evita zoom).

Panel: `wheel N`, `ΣΔY`, `scroll top/left` actualizados.

### 6. Type con ñ / á / emoji / CJK (`text-input`: 320, 111)

`type` no mueve el puntero ni hace click: primero **click** en `(320, 111)` para
enfocar (en la misma ventana enfocada queda `focus` target `text-input`; el
`activeElement` es `text-input`). Después `type` con:

```text
hola -áñ 😀 中文
```

Esperado:

- 13 eventos `input` sobre `text-input`, con `value` = prefijo creciente; el
  final: `value:"hola -áñ 😀 中文"`, `inputType:"insertText"`, `length:14`
  (UTF-16), `codePoints:13` (el emoji cuenta 1 code point, 2 unidades UTF-16).
- 13 `keydown` + 13 `keyup` (con wtype real los `key`/`code` de los no-ASCII
  pueden venir como `Unidentified`/vacío; lo que manda es el `value` final del
  `input` y del panel).
- Panel: `input.value` muestra el texto exacto y `· 13 cp`.

Para `submit:true`: llega `keydown Enter` / `keyup Enter` (no hay `<form>`, así
que Enter en el input no envía nada). El `keydown` de Enter también aparece si
tipeás un `\n` en el textarea.

**Textarea** (`textarea`: 180, 204): click ahí y `type` con un texto que
empiece con `-` y tenga salto de línea, p. ej.:

```text
-línea1
línea2 😀
```

Esperado: `value:"-línea1\nlínea2 😀"`, `length:17`, `codePoints:16`, un
`input` con `inputType:"insertLineBreak"` y `value:"-línea1\n"`, `keydown Enter`
target `textarea`; el panel muestra las dos líneas (`textarea.value · 16 cp`).
El `-` inicial verifica el manejo de `--` del lado de `wtype`.

### 7. Key press / down / up y foco (`text-input`: 320, 111)

Con `text-input` enfocado:

- `key` `z` con `event:"down"`: llega `keydown` `key:"z"` `code:"KeyZ"` y un
  `input` con `value` terminado en `z`; **no** llega `keyup` todavía.
- `key` `z` con `event:"up"`: llega `keyup` `z`; sin `keydown` nuevo.
- `key` `Escape` (`press`): `keydown`/`keyup` `key:"Escape"`, `code:"Escape"`,
  sin `input`.
- `key` `Enter` en el input: `keydown`/`keyup` `Enter`, sin `input` (no hay
  form). (En un botón enfocado, Enter/Espacio sí disparan `click` con
  `detail:0`; si no querés eso, dejá el foco en el input o en zona vacía.)
- `Tab`: `keydown` con `target:"text-input"`, `key:"Tab"`, `code:"Tab"`;
  el foco pasa a `textarea` → `blur` `text-input` (`related:"textarea"`) y
  `focus` `textarea` (`related:"text-input"`), y el `keyup` de Tab ya tiene
  `target:"textarea"`. Orden de Tab: `text-input` → `textarea` →
  `click-button` → `dbl-button` → `scroll-area` → `drag-box` → chrome.
- Click en zona vacía `(700, 650)`: `blur` del enfocado (related `null`),
  `activeElement` = `body`; el siguiente teclado tiene `target:"body"`.
- `focus`/`blur` requieren que la ventana tenga foco (`document.hasFocus()`);
  si no llegan, mirá el header (aviso) o `winfocus`/`winblur`.

### 8. Hotkey (combos seguros)

Combinaciones que no chocan con atajos de Firefox/Hyprland y que la página
además protege con `preventDefault`:

| hotkey | esperado en `/events` |
| --- | --- |
| `["shift","F4"]` | `keydown` `Shift`; `keydown` `F4` `shiftKey:true` `code:"F4"`; `keyup` `F4` `shiftKey:true`; `keyup` `Shift`. Llega como **Shift+F4** |
| `["ctrl","alt","k"]` | `keydown` `Control`, `Alt`, `k` con `ctrlKey:true, altKey:true`, `code:"KeyK"`; luego los `keyup` en orden inverso |
| `["alt","shift","p"]` | `keydown` `Alt`, `Shift`, `P` con `altKey:true, shiftKey:true`, `code:"KeyP"`; con Shift el `key` puede venir **mayúscula** (`"P"`): comparar `code` + modificadores |

Verificaciones:

- `target` es el elemento enfocado: si venías con el input enfocado, será
  `text-input`; si clickeaste zona vacía `(700, 650)`, `body`.
- **No** debe cambiar la URL ni recargarse la página (podés marcar
  `window.__m = 1` o simplemente ver que siguen llegando eventos y el panel
  conserva los contadores).
- No debe aparecer ninguna tecla espuria antes de la combinación (el bug F02
  mandaba un `KEY_A`/`a` por el flag inválido) ni quedar teclas sin `keyup`.
- Evitá para las pruebas: `Ctrl+W/T/N/Q/L/F`, `Alt+F4`, `F5`, `F11`, `F12`,
  `Ctrl+Shift+K/I` (consola/devtools), `Super+…`. Para recargar la página usá
  `F5` conscientemente o cerrá/abrí la pestaña.

### 9. Hover / move (`hover-target`: 488, 229)

Acción: `move` a `(488, 229)` (requiere captura fresca según la política v2).

Esperado:

- `mousemove` final con `clientX:488`, `clientY:229`, `buttons:0`,
  `target:"hover-target"` (los intermedios pueden aparecer si el puntero venía
  de lejos).
- `mouseover` con `target:"hover-target"` y `@488,229` (solo al entrar).
- Panel: `Hover · entra 1` / `hover 1`; en la captura la caja se ve verde
  (`#hover-target:hover`).
- Un `move` chico posterior (p. ej. 2 px) no supera el umbral, pero a los
  90 ms llega igual por trailing con la posición final.
- Salir (p. ej. `move` a `(700, 650)`) y volver: `hover` pasa a 2 y hay un
  segundo `mouseover` `hover-target`.

### 10. Foco (`text-input`, `click-button`, `textarea`)

Con la ventana enfocada:

1. Click en `(320, 111)`: `mousedown` → `focus` `target:"text-input"` →
   `mouseup` → `click`; panel `foco text-input`.
2. Click en `(419, 181)`: `blur` `text-input` `related:"click-button"`,
   `focus` `click-button`; panel `foco click-button`; `clics` sube.
3. Click en `(180, 204)` (textarea): `blur` `click-button`, `focus` `textarea`.
4. `Tab` (desde textarea): `blur` `textarea` `related:"click-button"`,
   `focus` `click-button`.
5. Click en `(700, 650)`: `blur` del que estuviera, sin `focus` nuevo; panel
   `foco —`.
6. Cambiar de ventana y volver: `winblur` / `winfocus` (útil para diagnosticar
   si el teclado no llega).

### 11. Cierre

- `POST /reset` final (opcional) y `Ctrl-C` al servidor; verificá en stdout
  `cierre limpio · N evento(s)`.
- Cerrá la ventana/pestaña de prueba. `test/e2e/.out/` es descartable.

---

## 6. Límites y cosas a tener en cuenta

- **Verifica efectos en la página**, no el estado del kernel ni del compositor:
  que el evento llegue prueba que el click/tecla apretó y soltó como se espera
  en el navegador. Un botón pegado se delata por `mouseup` faltante,
  `ratón: APRETADO` o `buttons:1` en los `mousemove`.
- **Foco de ventana**: sin foco, Firefox no entrega teclado ni `focus`/`blur`
  (en headless `document.hasFocus()` fue `false` y los clicks igual funcionaron
  pero sin `focus`). El header y `winfocus`/`winblur` lo hacen visible.
- **Firefox puede coalescer** `mousemove`/`wheel` y cambiar `deltaMode`; compará
  orden, targets, signo y coordenadas finales, no la cantidad exacta de eventos.
- El **drag** que cruza elementos genera un `click` en el ancestro común
  (`stage`); es comportamiento normal del navegador. Lo que importa:
  1 `mousedown`, `mousemove` con `buttons:1`, 1 `mouseup` con `buttons:0`, sin
  `mousedown` extra.
- **Unicode**: para caracteres no ASCII el `keydown` puede traer `key` =
  carácter y `code:""` (o `Unidentified` con wtype); `input.value` es la prueba
  exacta. `length` es UTF-16 y `codePoints` cuenta code points (emoji = 1).
- **Scroll**: el área arranca en `top=200, left=100` para poder ver ambos
  signos; `scroll` es debounced (80 ms) y refleja el estado final. La rueda
  fuera del área no scrollea la página a propósito (para no mover las coords).
- **No hagas zoom** (`Ctrl+rueda` está bloqueado; usá `Ctrl+0` si desconfiás) ni
  scrollees la página: las coordenadas asumen el stage fijo en `(0,0)`.
- **El servidor es de prueba**: escucha en loopback, sin auth ni CORS. No lo
  expongas en `0.0.0.0` ni lo dejes corriendo.
- `POST /reset` no toca la página (contadores/inputs); recargá para cerrar el
  círculo. El JSONL se trunca al arrancar el servidor.

---

## 7. Validación local hecha (sin GUI, sin input al escritorio)

No se usó la tool `desktop` ni se inyectó input en el escritorio. Se probó con
Node/curl y con **Firefox 159 headless + WebDriver BiDi** (input a nivel de
navegador dentro de un proceso headless con perfil temporal propio), sin tocar
la ventana viva de Firefox.

- `node --check` sobre `server.mjs` y sobre el JS inline de la página: OK.
- HTTP con curl/fetch: `GET /`, `/index.html`, `/favicon.ico`, `/events`,
  `HEAD`, 404, 405 con `Allow`, 400 (`invalid_json`, `event_must_be_object`,
  `event_type_required`), 413 (>256 KiB), reset (memoria + JSONL + `seq`),
  truncado al arrancar, `--out` default y relativo, `--port 0`, `--help`,
  opción desconocida (exit 2), puerto ocupado (exit 1), cierre con `SIGINT` y
  `SIGTERM` (exit 0, log de cierre).
- Navegador (1366×768 de ventana → viewport 1366×682, `dpr` 1, `chrome 0×86`):
  **80/80 checks** en `.out/verify.log`, entre ellos:
  - `ready` con `metrics` y `elements` medidos == tabla de este README
    (19 elementos, centros exactos); sin `scroll` inicial espurio.
  - click simple, doble clic (detail 1 y 2 + `dblclick`), clic derecho
    (`contextmenu prevented`), hover (entrada, trailing de 2 px, reentrada).
  - drag `(488,370)→(548,524)`: 1 `mousedown` + movimientos `buttons=1` +
    1 `mouseup` en `grid-g4` `buttons=0`, sin `mousedown` extra y sin
    `mousemove buttons=1` posterior; click posterior OK.
  - scroll: `+120` → `scrollTop` 200→320; `-120` → 200; `deltaX +80` →
    `scrollLeft` 100→180; `-80` → 100; rueda fuera del área: `wheel` pero sin
    scroll de página ni del área.
  - type: `hola -áñ 😀 中文` (13 `input`, prefijos, `length:14`, `codePoints:13`);
    textarea `-línea1\nlínea2 😀` (`insertLineBreak`, `length:17`,
    `codePoints:16`).
  - key down/up separados (`z`), Escape, Enter, Tab (foco pasa a textarea);
    hotkeys Shift+F4, Ctrl+Alt+K, Alt+Shift+P (con `key:"P"` al ir con Shift);
    sin navegación/recarga.
  - resize (`setViewport 1200×700`): evento `resize` con métricas nuevas y
    rects del stage estables.
  - JSONL en disco == `GET /events`; cola 0 / perdidos 0; reset final.
- **No verificable en headless**: `focus`/`blur` reales y foco de ventana
  (`document.hasFocus()` dio `false`). Se verificó que el handler de
  `focusin`/`focusout` emite `focus`/`blur` con `target` y `related` correctos
  despachando `FocusEvent` sintéticos, y que `Tab` cambia `activeElement`
  (`text-input` → `textarea`). Hay que confirmar `focus`/`blur` reales en la
  ventana viva; si no aparecen, revisar el aviso de foco del header.

Los artefactos de esa verificación van a `test/e2e/.out/` (ignorado por git y
descartable); no se versionan ni son parte del entregable.
