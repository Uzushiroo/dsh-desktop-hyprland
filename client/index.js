/**
 * Panel "Escritorio en vivo" del Web GUI — dsh-desktop-hyprland v2.
 *
 * Dos registros: el icono en la barra lateral (`sidebar.panellist`, id
 * `desktop`) y la vista principal (`main`, key `desktop`). El panel consume la
 * API local del plugin:
 *
 *   GET  /dsh-desktop/state        (header x-dsh-desktop-token)
 *   GET  /dsh-desktop/frame        (header x-dsh-desktop-token, JPEG -> blob URL)
 *   POST /dsh-desktop/control      { action: "pause" | "resume" }
 *   POST /dsh-desktop/permissions  { action: "revoke", app } | { action: "reset" }
 *
 * El token y el intervalo los inyecta el Host en `globalThis.__DSH_DESKTOP__`;
 * no viaja nunca en la query string. Los textos salen del namespace de locale
 * `dsh-desktop-hyprland` (es/en); si el asiento `t` no está disponible se usa
 * navigator.language como fallback. Sin dependencias npm y sin JSX: el archivo
 * se carga tal cual con `window.__ModuleLoader__.load`.
 *
 * @module dsh-desktop-hyprland/client
 */
window.__ModuleLoader__.load({
  id: 'dsh-desktop-hyprland',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** Namespace de los diccionarios del panel (es/en). */
    const NS = 'dsh-desktop-hyprland'
    const PLUGIN_NAME = 'dsh-desktop-hyprland'
    const STYLE_ID = 'dsh-desktop-hyprland-panel'

    const DEFAULT_INTERVAL_MS = 2000
    const MIN_INTERVAL_MS = 1000
    const MAX_INTERVAL_MS = 10000
    const MAX_HISTORY = 12
    const HISTORY_SCROLL_ROWS = 10
    const REFRESH_MIN_MS = 320
    const ERROR_LIFETIME_MS = 8000
    // Un pedido de state/frame que no responde en este tiempo se aborta y se
    // muestra como error de red; el próximo tick reintenta.
    const REQUEST_TIMEOUT_MS = 8000

    /* ------------------------------------------------------------------ *
     * Diccionarios (flat keys; el locale del cliente elige es/en/fallback) *
     * ------------------------------------------------------------------ */

    const en = {
      nav: 'Desktop',
      title: 'Live desktop',
      kicker: 'Hyprland · desktop control',
      live: 'Live',
      paused: 'Paused',
      connecting: 'Connecting…',
      offline: 'Offline',
      offlineAuth: 'Auth error',
      stop: 'Pause desktop',
      stopBusy: 'Pausing…',
      resume: 'Resume desktop',
      resumeBusy: 'Resuming…',
      stopScope: 'Pauses only the desktop tool; the agent, bash and file access keep working.',
      resumeScope: 'Resumes the desktop tool; the agent, bash and file access keep working.',
      refreshAria: 'Refresh panel state',
      statusLive: 'Agent live: the desktop tool can operate.',
      statusPaused: 'Desktop paused: the desktop tool is blocked; the agent, bash and files keep working.',
      statusOffline: 'Panel offline: no connection to the Host.',
      statusOfflineAuth: 'Panel authentication failed: reload the page; if it persists, restart DSH.',
      statusConnecting: 'Connecting to the Host.',
      pausedTitle: 'Desktop paused',
      pausedBody: 'The desktop tool will not act until you resume. The agent, bash and file access keep working.',
      preview: 'Preview',
      previewAlt: 'Current screen capture',
      waitingTitle: 'Waiting for the first capture…',
      waitingBody: 'It appears when a capture is available.',
      frameFailed: 'Capture unavailable',
      frameAuth: 'The Host rejected the token. Reload the page; if it persists, restart DSH.',
      frameNetwork: 'No connection to the Host. Retrying…',
      frameFailedStatus: 'The Host answered {status}. Retrying…',
      stalePreview: 'Outdated',
      captureScreen: 'screen',
      activeWindow: 'Active window',
      unknownApp: 'unknown app',
      noActive: 'No focused window',
      windowIdTitle: 'Window id',
      geometryTitle: 'Window geometry',
      wsTitle: 'Workspace {n}',
      lastAction: 'Last action',
      noActions: 'No actions yet',
      input: 'Input',
      uinputLabel: 'uinput',
      uinputTitle: '/dev/uinput access',
      daemonLabel: 'daemon',
      daemonTitle: 'ydotoold daemon',
      uinputReady: 'ready',
      uinputMissing: 'no access',
      daemonReady: 'running',
      daemonStopped: 'stopped',
      daemonUnavailable: 'unavailable',
      inputUnknown: 'unknown',
      inputHintUinput: 'Run ./setup/setup-uinput.sh once with sudo (inside the plugin folder).',
      inputHintDaemon: 'Pointer and keyboard hold input starts its private ydotoold on first use.',
      inputHintMissingTools: 'Install ydotool/ydotoold (1.0.4+); pointer buttons and key holds need them.',
      screen: 'Screen',
      noScreen: 'No display info',
      monitorsCount: '{n} monitors',
      history: 'Action history',
      noHistory: 'No history yet',
      noHistoryHint: 'The last 12 actions appear here.',
      permissions: 'App permissions',
      permsDesc: 'The agent asks before observing or controlling an app. Session applies only while this session is active; Always is saved and survives restarts. Forget or Ask again clears the decision so it asks next time.',
      permsEmpty: 'No app permissions yet',
      permsEmptyHint: 'They appear here when the agent asks for access to an app.',
      allow: 'Allow',
      deny: 'Deny',
      scopeSession: 'Session',
      scopePersistent: 'Always',
      forget: 'Forget',
      forgetAria: 'Forget permission for {app}',
      forgetHint: 'Removes the permission; the agent will ask again next time.',
      reask: 'Ask again',
      reaskAria: 'Clear denial for {app} and ask again',
      reaskHint: 'Removes the saved denial; the agent will ask again next time.',
      clearAll: 'Clear permissions',
      clearAllAria: 'Clear all app permissions',
      clearing: 'Clearing…',
      clearConfirm: 'Remove every session and saved permission?',
      clearConfirmSub: 'The agent will ask again for each app.',
      clearConfirmGroup: 'Confirm clearing permissions',
      cancel: 'Cancel',
      clearYes: 'Clear all',
      consentAutonomous: 'Per-app consent is off (autonomous mode): the agent can operate without asking.',
      consentApprovalAll: 'approval: all is active, so every action asks for approval regardless of app permissions.',
      consentApprovalNone: 'approval: none is active: nothing asks for approval, including app access.',
      exeTitle: 'Executable: {path}',
      ok: 'ok',
      failed: 'failed',
      unknown: 'unknown',
      justNow: 'just now',
      secondsAgo: '{n}s ago',
      minutesAgo: '{n}m ago',
      hoursAgo: '{n}h ago',
      daysAgo: '{n}d ago',
      footerNote: 'Pause only stops the desktop tool; the agent, bash and file access keep working.',
      errAuth: 'The Host rejected the panel token. Reload the page; if the error persists, restart DSH (the Host may still be running an older version of the plugin).',
      actionPause: 'pause',
      actionResume: 'resume',
      fromPanel: 'from the panel',
      pausedByUser: 'paused by the user',
      aborted: 'aborted',
      errNoToken: 'The panel did not receive the Host token. Reload the page.',
      errNotFound: 'The panel routes are not mounted. Check that the plugin is loaded in this profile.',
      errServer: 'The Host answered with an error ({status}). Retrying…',
      errNetworkBody: 'The panel could not read the plugin state. Check that the Host is still running.',
      errBad: 'Unexpected answer from the Host. Retrying…',
      staleRetry: 'Showing the last known state. Retrying…',
      errorTitleAuth: 'Panel authentication failed',
      errorTitleRoute: 'Panel routes unavailable',
      errorTitleServer: 'Host error',
      errorTitleNetwork: 'No connection to the Host',
      errorTitleBad: 'Unexpected Host response',
      reloadPage: 'Reload page',
      reloadHint: 'Reload the page to try again.',
      retry: 'Retry',
      retryAuto: 'Retrying automatically.',
      controlFailed: 'The Host refused the change ({status}).',
      controlFailedNet: 'Could not reach the Host to change the state.',
      permFailed: 'The Host rejected the change ({status}).',
      permNetwork: 'Could not reach the Host.',
      permGone: 'That permission was already gone. Refreshing the list.',
    }

    const es = {
      nav: 'Escritorio',
      title: 'Escritorio en vivo',
      kicker: 'Hyprland · control del escritorio',
      live: 'En vivo',
      paused: 'Pausado',
      connecting: 'Conectando…',
      offline: 'Sin conexión',
      offlineAuth: 'Error de autenticación',
      stop: 'Pausar escritorio',
      stopBusy: 'Pausando…',
      resume: 'Reanudar escritorio',
      resumeBusy: 'Reanudando…',
      stopScope: 'Pausa solo la tool desktop; el agente, bash y los archivos siguen funcionando.',
      resumeScope: 'Reanuda la tool desktop; el agente, bash y los archivos siguen funcionando.',
      refreshAria: 'Actualizar el estado del panel',
      statusLive: 'Agente en vivo: la tool desktop puede operar.',
      statusPaused: 'Escritorio pausado: la tool desktop está bloqueada; el agente, bash y los archivos siguen funcionando.',
      statusOffline: 'Panel sin conexión: no se pudo contactar al Host.',
      statusOfflineAuth: 'Falló la autenticación del panel: recargá la página; si sigue, reiniciá DSH.',
      statusConnecting: 'Conectando con el Host.',
      pausedTitle: 'Escritorio pausado',
      pausedBody: 'La tool desktop no va a operar hasta que reanudes. El agente, bash y los archivos siguen disponibles.',
      preview: 'Vista previa',
      previewAlt: 'Captura actual de la pantalla',
      waitingTitle: 'Esperando la primera captura…',
      waitingBody: 'Aparece cuando hay una captura disponible.',
      frameFailed: 'Captura no disponible',
      frameAuth: 'El Host rechazó el token. Recargá la página; si sigue, reiniciá DSH.',
      frameNetwork: 'Sin conexión con el Host. Reintentando…',
      frameFailedStatus: 'El Host respondió {status}. Reintentando…',
      stalePreview: 'Desactualizada',
      captureScreen: 'pantalla',
      activeWindow: 'Ventana activa',
      unknownApp: 'app sin nombre',
      noActive: 'Sin ventana activa',
      windowIdTitle: 'Id de ventana',
      geometryTitle: 'Geometría de la ventana',
      wsTitle: 'Espacio {n}',
      lastAction: 'Última acción',
      noActions: 'Todavía no hay acciones',
      input: 'Input',
      uinputLabel: 'uinput',
      uinputTitle: 'Acceso a /dev/uinput',
      daemonLabel: 'daemon',
      daemonTitle: 'Daemon ydotoold',
      uinputReady: 'listo',
      uinputMissing: 'sin acceso',
      daemonReady: 'activo',
      daemonStopped: 'detenido',
      daemonUnavailable: 'no disponible',
      inputUnknown: 'sin datos',
      inputHintUinput: 'Corre setup/setup-uinput.sh una vez con sudo (dentro de la carpeta del plugin).',
      inputHintDaemon: 'El puntero y las teclas sostenidas usan un ydotoold privado que arranca al primer uso.',
      inputHintMissingTools: 'Instalá ydotool/ydotoold (1.0.4+); los botones del puntero y las teclas sostenidas lo necesitan.',
      screen: 'Pantalla',
      noScreen: 'Sin datos de pantalla',
      monitorsCount: '{n} monitores',
      history: 'Historial de acciones',
      noHistory: 'Sin historial todavía',
      noHistoryHint: 'Las últimas 12 acciones aparecen acá.',
      permissions: 'Permisos de apps',
      permsDesc: 'El agente pide permiso antes de observar o controlar una app. «Sesión» vale mientras esta sesión esté activa; «Siempre» se guarda y sobrevive reinicios. Olvidar o Pedir de nuevo borran la decisión para que se vuelva a preguntar.',
      permsEmpty: 'Sin permisos de apps todavía',
      permsEmptyHint: 'Aparecen acá cuando el agente pide acceso a una app.',
      allow: 'Permite',
      deny: 'Niega',
      scopeSession: 'Sesión',
      scopePersistent: 'Siempre',
      forget: 'Olvidar',
      forgetAria: 'Olvidar el permiso de {app}',
      forgetHint: 'Quita el permiso; la próxima vez se vuelve a preguntar.',
      reask: 'Pedir de nuevo',
      reaskAria: 'Quitar el rechazo de {app} y volver a preguntar',
      reaskHint: 'Quita el rechazo guardado; la próxima vez se vuelve a preguntar.',
      clearAll: 'Limpiar permisos',
      clearAllAria: 'Limpiar todos los permisos de apps',
      clearing: 'Borrando…',
      clearConfirm: '¿Borrar todos los permisos de sesión y guardados?',
      clearConfirmSub: 'El agente va a volver a preguntar por cada app.',
      clearConfirmGroup: 'Confirmar limpieza de permisos',
      cancel: 'Cancelar',
      clearYes: 'Borrar todo',
      consentAutonomous: 'El consentimiento por app está desactivado (modo autónomo): el agente puede operar sin preguntar.',
      consentApprovalAll: 'approval: all está activo: cada acción pide aprobación, aunque la app tenga permiso.',
      consentApprovalNone: 'approval: none está activo: nada pide aprobación, ni el acceso por app.',
      exeTitle: 'Ejecutable: {path}',
      ok: 'ok',
      failed: 'falló',
      unknown: 'sin datos',
      justNow: 'recién',
      secondsAgo: 'hace {n} s',
      minutesAgo: 'hace {n} min',
      hoursAgo: 'hace {n} h',
      daysAgo: 'hace {n} d',
      footerNote: 'Pausar frena solo la tool desktop; el agente, bash y los archivos siguen disponibles.',
      errAuth: 'El Host rechazó el token del panel. Recargá la página; si el error sigue, reiniciá DSH (el Host puede tener una versión anterior del plugin).',
      actionPause: 'pausa',
      actionResume: 'reanudación',
      fromPanel: 'desde el panel',
      pausedByUser: 'pausado por el usuario',
      aborted: 'abortado',
      errNoToken: 'El panel no recibió el token del Host. Recarga la página.',
      errNotFound: 'Las rutas del panel no están montadas. Revisa que el plugin esté cargado en este perfil.',
      errServer: 'El Host respondió con un error ({status}). Reintentando…',
      errNetworkBody: 'El panel no pudo leer el estado del plugin. Revisa que el Host siga activo.',
      errBad: 'Respuesta inesperada del Host. Reintentando…',
      staleRetry: 'Se muestra el último estado conocido. Reintentando…',
      errorTitleAuth: 'No se pudo autenticar el panel',
      errorTitleRoute: 'Rutas del panel no disponibles',
      errorTitleServer: 'Error del Host',
      errorTitleNetwork: 'Sin conexión con el Host',
      errorTitleBad: 'Respuesta inesperada del Host',
      reloadPage: 'Recargar página',
      reloadHint: 'Recarga la página para reintentar.',
      retry: 'Reintentar',
      retryAuto: 'Reintentando automáticamente.',
      controlFailed: 'El Host rechazó el cambio ({status}).',
      controlFailedNet: 'No se pudo contactar al Host para cambiar el estado.',
      permFailed: 'El Host rechazó el cambio ({status}).',
      permNetwork: 'No se pudo contactar al Host.',
      permGone: 'Ese permiso ya no existía. Actualizando la lista.',
    }

    /* ------------------------------------------------------------------ *
     * Estilos: tokens DSH (--dsw-alias-*) con fallbacks oscuros claros.   *
     * El bloque se inyecta una vez en <head> y se retira al desmontar.    *
     * ------------------------------------------------------------------ */

    const STYLES = `
.dshd-root {
  --dshd-bg: var(--dsw-alias-bg-base, #151517);
  --dshd-card: var(--dsw-alias-card-fill, #212123);
  --dshd-elev: var(--dsw-alias-bg-layer-2, #2c2c2e);
  --dshd-elev-2: var(--dsw-alias-bg-layer-3, #353638);
  --dshd-border: var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.07));
  --dshd-border-strong: var(--dsw-alias-border-l2, rgba(255, 255, 255, 0.12));
  --dshd-text: var(--dsw-alias-label-primary, #f9fafb);
  --dshd-text-2: var(--dsw-alias-label-secondary, #cfd3d6);
  --dshd-muted: var(--dsw-alias-label-secondary, #cfd3d6);
  --dshd-faint: var(--dsw-alias-label-secondary, #cfd3d6);
  --dshd-accent: var(--dsw-alias-state-business-primary, #7aaaff);
  --dshd-success: var(--dsw-alias-state-success-primary, #22c55e);
  --dshd-warn: var(--dsw-alias-state-warn-primary, #f59e0b);
  --dshd-error: var(--dsw-alias-state-error-primary, #f25a5a);
  --dshd-hover: var(--dsw-alias-interactive-bg-hover, rgba(255, 255, 255, 0.08));
  --dshd-hover-danger: var(--dsw-alias-interactive-bg-hover-danger, rgba(242, 90, 90, 0.15));
  --dshd-primary-fill: var(--dsw-alias-button-primary-fill, #f9fafb);
  --dshd-primary-hover: var(--dsw-alias-button-primary-hover, #e9ebee);
  --dshd-primary-ink: var(--dsw-alias-label-primary-foreground, #0f1115);
  --dshd-focus: var(--dsw-alias-state-business-primary, #7aaaff);
  --dshd-radius: 14px;
  --dshd-mono: var(--ds-font-family-code, 'SF Mono', 'JetBrains Mono', 'Fira Code', Consolas, 'Liberation Mono', Menlo, monospace);
  --dshd-sans: var(--dsw-font-family, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Helvetica Neue', Arial, sans-serif);
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
  background: var(--dshd-bg);
  color: var(--dshd-text);
  font-family: var(--dshd-sans);
  font-size: 13px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  scrollbar-width: thin;
  scrollbar-color: var(--dshd-border-strong) transparent;
  /* El panel se adapta a su propio ancho (main de DSH o ventana angosta),
     no solo al viewport; el fallback por viewport va más abajo. */
  container-type: inline-size;
  container-name: dshd;
}

.dshd-root *,
.dshd-root *::before,
.dshd-root *::after {
  box-sizing: border-box;
}

.dshd-root button {
  font-family: inherit;
}

.dshd-shell {
  width: 100%;
  max-width: 1200px;
  margin: 0 auto;
  padding: clamp(14px, 2.2vw, 24px) clamp(14px, 2.2vw, 24px) 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dshd-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
  border: 0;
}

/* Header -------------------------------------------------------------- */

.dshd-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px 16px;
  flex-wrap: wrap;
}

.dshd-head-id {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.dshd-glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  flex: none;
  border-radius: 11px;
  border: 1px solid var(--dshd-border-strong);
  background: linear-gradient(180deg, var(--dshd-elev), var(--dshd-card));
  color: var(--dshd-text);
}

.dshd-head-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dshd-title {
  margin: 0;
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.012em;
  line-height: 1.25;
  color: var(--dshd-text);
}

.dshd-kicker {
  margin: 0;
  font-size: 11.5px;
  color: var(--dshd-faint);
  letter-spacing: 0.01em;
}

.dshd-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

/* Status pill --------------------------------------------------------- */

.dshd-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 28px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--dshd-border-strong);
  background: var(--dshd-elev);
  color: var(--dshd-text);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.005em;
  white-space: nowrap;
}

.dshd-pill[data-state='live'] {
  border-color: color-mix(in srgb, var(--dshd-success) 38%, transparent);
  background: color-mix(in srgb, var(--dshd-success) 12%, transparent);
}

.dshd-pill[data-state='paused'] {
  border-color: color-mix(in srgb, var(--dshd-warn) 40%, transparent);
  background: color-mix(in srgb, var(--dshd-warn) 12%, transparent);
}

.dshd-pill[data-state='offline'] {
  border-color: color-mix(in srgb, var(--dshd-error) 38%, transparent);
  background: color-mix(in srgb, var(--dshd-error) 12%, transparent);
}

.dshd-pill[data-state='connecting'] {
  color: var(--dshd-text-2);
}

.dshd-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: none;
  background: var(--dshd-muted);
}

.dshd-dot[data-tone='ok'] { background: var(--dshd-success); }
.dshd-dot[data-tone='warn'] { background: var(--dshd-warn); }
.dshd-dot[data-tone='bad'] { background: var(--dshd-error); }
.dshd-dot[data-tone='accent'] { background: var(--dshd-accent); }
.dshd-dot[data-tone='muted'] { background: var(--dshd-faint); }

.dshd-pill[data-state='live'] .dshd-dot {
  animation: dshd-pulse 2.6s ease-out infinite;
}

@keyframes dshd-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--dshd-success) 45%, transparent); }
  70% { box-shadow: 0 0 0 5px transparent; }
  100% { box-shadow: 0 0 0 0 transparent; }
}

/* Buttons ------------------------------------------------------------- */

.dshd-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dshd-text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.005em;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, opacity 140ms ease, transform 90ms ease;
}

.dshd-btn:hover {
  background: var(--dshd-hover);
}

.dshd-btn:active {
  transform: translateY(0.5px);
}

.dshd-btn:focus-visible {
  outline: 2px solid var(--dshd-focus);
  outline-offset: 2px;
}

.dshd-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
  transform: none;
}

.dshd-btn:disabled:hover {
  background: transparent;
}

.dshd-btn svg {
  flex: none;
}

.dshd-btn-primary {
  background: var(--dshd-primary-fill);
  color: var(--dshd-primary-ink);
  border-color: transparent;
}

.dshd-btn-primary:hover,
.dshd-btn-primary:active {
  background: var(--dshd-primary-hover);
}

.dshd-btn-primary:disabled:hover {
  background: var(--dshd-primary-fill);
}

.dshd-btn-ghost {
  border-color: var(--dshd-border-strong);
  color: var(--dshd-text-2);
  background: transparent;
}

.dshd-btn-ghost:hover {
  color: var(--dshd-text);
  background: var(--dshd-hover);
}

.dshd-btn-danger {
  border-color: color-mix(in srgb, var(--dshd-error) 42%, transparent);
  color: var(--dshd-error);
  background: transparent;
}

.dshd-btn-danger:hover {
  background: var(--dshd-hover-danger);
}

.dshd-btn-icon {
  width: 32px;
  padding: 0;
}

.dshd-btn-sm {
  height: 27px;
  padding: 0 9px;
  border-radius: 8px;
  gap: 5px;
  font-size: 11.5px;
}

.dshd-btn-icon.dshd-btn-sm {
  width: 27px;
}

.dshd-spin {
  animation: dshd-spin 900ms linear infinite;
}

@keyframes dshd-spin {
  to { transform: rotate(360deg); }
}

/* Banners ------------------------------------------------------------- */

.dshd-banner {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--dshd-border-strong);
  background: var(--dshd-elev);
  color: var(--dshd-text-2);
  font-size: 12.5px;
  line-height: 1.5;
}

.dshd-banner[data-tone='warn'] {
  border-color: color-mix(in srgb, var(--dshd-warn) 34%, transparent);
  background: color-mix(in srgb, var(--dshd-warn) 10%, transparent);
}

.dshd-banner[data-tone='bad'] {
  border-color: color-mix(in srgb, var(--dshd-error) 34%, transparent);
  background: color-mix(in srgb, var(--dshd-error) 10%, transparent);
}

.dshd-banner-icon {
  flex: none;
  margin-top: 1px;
  color: var(--dshd-warn);
}

.dshd-banner[data-tone='bad'] .dshd-banner-icon {
  color: var(--dshd-error);
}

.dshd-banner-body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dshd-banner-title {
  color: var(--dshd-text);
  font-size: 12.5px;
  font-weight: 600;
}

.dshd-banner-text {
  color: var(--dshd-text-2);
  overflow-wrap: anywhere;
}

/* Layout -------------------------------------------------------------- *
 * Áreas: preview + permisos arriba, tarjetas de estado a ancho completo, *
 * historial a ancho completo. En angosto se apila en el orden del DOM:   *
 * preview, tarjetas, historial, permisos.                                */

.dshd-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 332px;
  grid-template-areas:
    'preview perms'
    'cards cards'
    'history history';
  gap: 14px;
  align-items: start;
  min-width: 0;
}

/* Cards --------------------------------------------------------------- */

.dshd-card {
  min-width: 0;
  padding: 14px 16px;
  border-radius: var(--dshd-radius);
  border: 1px solid var(--dshd-border);
  background: var(--dshd-card);
}

.dshd-preview-card {
  grid-area: preview;
  padding: 12px 14px 14px;
}

.dshd-history-card {
  grid-area: history;
}

.dshd-perms-card {
  grid-area: perms;
}

.dshd-card-head {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  row-gap: 6px;
  min-height: 20px;
  margin-bottom: 10px;
}

.dshd-card-icon {
  flex: none;
  color: var(--dshd-muted);
}

.dshd-card-title {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.075em;
  text-transform: uppercase;
  color: var(--dshd-muted);
  line-height: 1.4;
}

.dshd-head-meta {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11.5px;
  color: var(--dshd-muted);
}

.dshd-count {
  font-family: var(--dshd-mono);
  font-size: 10.5px;
  color: var(--dshd-faint);
}

.dshd-head-action {
  margin-left: auto;
}

/* Chips and small primitives ------------------------------------------ */

.dshd-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 20px;
  max-width: 100%;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--dshd-border);
  background: var(--dshd-elev);
  color: var(--dshd-text-2);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dshd-mono {
  font-family: var(--dshd-mono);
  font-size: 11px;
  letter-spacing: -0.01em;
}

.dshd-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 21px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--dshd-border-strong);
  background: var(--dshd-elev);
  color: var(--dshd-text);
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.dshd-state[data-tone='ok'] {
  border-color: color-mix(in srgb, var(--dshd-success) 30%, transparent);
  background: color-mix(in srgb, var(--dshd-success) 10%, transparent);
}

.dshd-state[data-tone='bad'] {
  border-color: color-mix(in srgb, var(--dshd-error) 32%, transparent);
  background: color-mix(in srgb, var(--dshd-error) 10%, transparent);
}

.dshd-state[data-tone='warn'] {
  border-color: color-mix(in srgb, var(--dshd-warn) 32%, transparent);
  background: color-mix(in srgb, var(--dshd-warn) 10%, transparent);
}

.dshd-code {
  display: inline-flex;
  align-items: center;
  height: 20px;
  max-width: 100%;
  padding: 0 6px;
  border-radius: 5px;
  border: 1px solid var(--dshd-border);
  background: var(--dshd-elev);
  color: var(--dshd-text);
  font-family: var(--dshd-mono);
  font-size: 11px;
  line-height: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dshd-ago {
  margin-left: auto;
  font-size: 11.5px;
  color: var(--dshd-faint);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dshd-meta-ago {
  font-size: 11px;
  color: var(--dshd-faint);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Preview ------------------------------------------------------------- */

.dshd-preview-meta {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  font-size: 11px;
  color: var(--dshd-muted);
  min-width: 0;
}

.dshd-stage-wrap {
  display: flex;
  justify-content: center;
  overflow: hidden;
  border-radius: 10px;
  border: 1px solid var(--dshd-border);
  background: #08090c;
}

.dshd-stage {
  position: relative;
  width: 100%;
  max-width: calc(min(52vh, 560px) * 16 / 9);
  aspect-ratio: 16 / 9;
  display: flex;
  align-items: center;
  justify-content: center;
  background: radial-gradient(120% 120% at 50% 0%, #171b23 0%, #0a0b0e 72%);
  overflow: hidden;
}

.dshd-shot {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
  animation: dshd-fade-in 220ms ease-out;
}

@keyframes dshd-fade-in {
  from { opacity: 0.72; }
  to { opacity: 1; }
}

.dshd-stage-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 18px;
  text-align: center;
}

.dshd-stage-empty-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  margin-bottom: 5px;
  border-radius: 14px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(255, 255, 255, 0.05);
  color: rgba(255, 255, 255, 0.55);
}

.dshd-stage-empty-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: #e7e9ec;
}

.dshd-stage-empty-sub {
  margin: 0;
  max-width: 340px;
  font-size: 11.5px;
  line-height: 1.5;
  color: #9aa0a8;
}

/* Cards grid ---------------------------------------------------------- */

.dshd-cards {
  grid-area: cards;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  min-width: 0;
}

/* Active window ------------------------------------------------------- */

.dshd-window {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.dshd-window-top {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dshd-app-badge {
  flex: none;
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  border: 1px solid var(--dshd-border-strong);
  background: var(--dshd-elev);
  color: var(--dshd-text);
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  text-transform: uppercase;
}

.dshd-window-names {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.dshd-app-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--dshd-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dshd-app-title {
  font-size: 12px;
  line-height: 1.4;
  color: var(--dshd-text-2);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.dshd-meta-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  min-width: 0;
}

/* Last action --------------------------------------------------------- */

.dshd-last {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.dshd-last-top {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
  min-width: 0;
}

.dshd-last-detail {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--dshd-text-2);
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

/* Input --------------------------------------------------------------- */

.dshd-input {
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
}

.dshd-input-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
}

.dshd-input-name {
  font-family: var(--dshd-mono);
  font-size: 11.5px;
  color: var(--dshd-text-2);
}

.dshd-input-val {
  margin-left: auto;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--dshd-text);
  white-space: nowrap;
}

.dshd-input-val[data-tone='bad'] {
  color: var(--dshd-error);
}

.dshd-input-val[data-tone='muted'] {
  color: var(--dshd-muted);
  font-weight: 500;
}

.dshd-hint {
  margin: 1px 0 0;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dshd-muted);
  overflow-wrap: anywhere;
}

.dshd-hint svg {
  flex: none;
  margin-top: 1.5px;
}

/* Screen -------------------------------------------------------------- */

.dshd-screen {
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.dshd-screen-row {
  display: flex;
  align-items: baseline;
  gap: 4px 8px;
  flex-wrap: wrap;
  min-width: 0;
}

.dshd-screen-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--dshd-text);
  overflow-wrap: anywhere;
}

.dshd-screen-dim {
  font-size: 12px;
  color: var(--dshd-text-2);
  font-variant-numeric: tabular-nums;
}

.dshd-screen-extra {
  font-size: 11.5px;
  color: var(--dshd-faint);
}

/* Empty states -------------------------------------------------------- */

.dshd-empty {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
  line-height: 1.5;
}

.dshd-empty svg {
  flex: none;
  margin-top: 2px;
  color: var(--dshd-faint);
}

.dshd-empty-title {
  color: var(--dshd-text-2);
  font-weight: 500;
}

.dshd-empty-hint {
  margin-top: 1px;
  font-size: 11.5px;
  color: var(--dshd-faint);
}

/* History ------------------------------------------------------------- */

.dshd-history-wrap {
  position: relative;
}

.dshd-history {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 26px;
  align-content: start;
  max-height: 280px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: var(--dshd-border-strong) transparent;
}

.dshd-history::-webkit-scrollbar {
  width: 8px;
}

.dshd-history::-webkit-scrollbar-thumb {
  border-radius: 999px;
  border: 2px solid transparent;
  background: var(--dshd-border-strong);
  background-clip: content-box;
}

.dshd-hist {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  min-width: 0;
  padding: 7px 4px 7px 0;
  border-top: 1px solid var(--dshd-border);
}

.dshd-hist:nth-child(-n + 2) {
  border-top: 0;
  padding-top: 2px;
}

.dshd-hist:last-child {
  padding-bottom: 2px;
}

.dshd-hist-icon {
  flex: none;
  display: inline-flex;
  margin-top: 2px;
  color: var(--dshd-muted);
}

.dshd-hist-icon[data-tone='ok'] { color: var(--dshd-success); }
.dshd-hist-icon[data-tone='bad'] { color: var(--dshd-error); }
.dshd-hist-icon[data-tone='muted'] { color: var(--dshd-faint); }

.dshd-hist-body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dshd-hist-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.dshd-hist-detail {
  margin: 0;
  font-size: 12px;
  line-height: 1.45;
  color: var(--dshd-text-2);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dshd-history-fade {
  display: none;
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 24px;
  border-radius: 0 0 8px 8px;
  background: linear-gradient(to bottom, transparent, var(--dshd-card));
  pointer-events: none;
}

.dshd-history-fade[data-fade='always'] {
  display: block;
}

/* Permissions --------------------------------------------------------- */

.dshd-desc {
  margin: 0 0 12px;
  font-size: 12px;
  line-height: 1.55;
  color: var(--dshd-muted);
}

.dshd-note {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0 0 12px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--dshd-warn) 30%, transparent);
  background: color-mix(in srgb, var(--dshd-warn) 9%, transparent);
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dshd-text-2);
}

.dshd-note svg {
  flex: none;
  margin-top: 1px;
  color: var(--dshd-warn);
}

.dshd-confirm {
  margin: 0 0 12px;
  padding: 10px 11px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--dshd-error) 32%, transparent);
  background: color-mix(in srgb, var(--dshd-error) 8%, transparent);
}

.dshd-confirm-text {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dshd-text);
  font-weight: 600;
}

.dshd-confirm-text span {
  display: block;
  margin-top: 2px;
  font-size: 11.5px;
  font-weight: 400;
  color: var(--dshd-text-2);
}

.dshd-confirm-actions {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.dshd-perms {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.dshd-perm {
  display: flex;
  align-items: center;
  gap: 7px 10px;
  flex-wrap: wrap;
  min-width: 0;
  padding: 10px 0;
  border-top: 1px solid var(--dshd-border);
}

.dshd-perm:first-child {
  border-top: 0;
  padding-top: 2px;
}

.dshd-perm:last-child {
  padding-bottom: 2px;
}

.dshd-perm-main {
  flex: 1 1 150px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.dshd-perm-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.35;
  color: var(--dshd-text);
  overflow-wrap: anywhere;
}

.dshd-perm-exe {
  font-family: var(--dshd-mono);
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--dshd-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}

.dshd-perm-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  margin-top: 2px;
}

.dshd-perm-action {
  flex: none;
  margin-left: auto;
}

.dshd-inline-error {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin: 0 0 10px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dshd-error);
  overflow-wrap: anywhere;
}

.dshd-inline-error svg {
  flex: none;
  margin-top: 1.5px;
}

.dshd-empty-perms {
  padding: 10px 0 2px;
}

/* Footer -------------------------------------------------------------- */

.dshd-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 16px;
  flex-wrap: wrap;
  padding: 2px 2px 0;
}

.dshd-foot-note {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 7px;
  max-width: 760px;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--dshd-faint);
}

.dshd-foot-note svg {
  flex: none;
  margin-top: 1.5px;
  color: var(--dshd-muted);
}

.dshd-version {
  font-family: var(--dshd-mono);
  font-size: 10.5px;
  letter-spacing: 0.01em;
  color: var(--dshd-faint);
  white-space: nowrap;
}

/* Error card ---------------------------------------------------------- */

.dshd-error-wrap {
  display: flex;
  justify-content: center;
  padding: 16px 0 8px;
}

.dshd-error-card {
  width: 100%;
  max-width: 560px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 9px;
  padding: 28px 24px;
  border-radius: var(--dshd-radius);
  border: 1px solid var(--dshd-border);
  background: var(--dshd-card);
  text-align: center;
}

.dshd-error-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  border-radius: 13px;
  border: 1px solid color-mix(in srgb, var(--dshd-error) 32%, transparent);
  background: color-mix(in srgb, var(--dshd-error) 10%, transparent);
  color: var(--dshd-error);
}

.dshd-error-title {
  margin: 2px 0 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--dshd-text);
}

.dshd-error-body {
  margin: 0;
  max-width: 420px;
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--dshd-text-2);
  overflow-wrap: anywhere;
}

.dshd-error-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--dshd-faint);
}

.dshd-error-actions {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 5px;
}

/* Skeleton ------------------------------------------------------------ */

.dshd-skel {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 3px 0;
}

.dshd-skel-line {
  display: block;
  height: 11px;
  border-radius: 5px;
  background: linear-gradient(90deg, var(--dshd-elev) 0%, var(--dshd-elev-2) 45%, var(--dshd-elev) 100%);
  background-size: 200% 100%;
  animation: dshd-shimmer 1.6s ease-in-out infinite;
}

@keyframes dshd-shimmer {
  0% { background-position: 200% 0; }
  100% { background-position: -200% 0; }
}

/* Responsive ---------------------------------------------------------- *
 * Primer nivel: container queries sobre el ancho real del panel (main de  *
 * DSH o ventana angosta). Segundo nivel: fallback por viewport para      *
 * navegadores sin container queries.                                     */

@container dshd (max-width: 1080px) {
  .dshd-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@container dshd (max-width: 840px) {
  .dshd-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'preview'
      'cards'
      'history'
      'perms';
  }
}

@container dshd (max-width: 720px) {
  .dshd-history {
    grid-template-columns: minmax(0, 1fr);
  }
  .dshd-history-fade {
    display: block;
  }
  .dshd-hist:nth-child(-n + 2) {
    border-top: 1px solid var(--dshd-border);
    padding-top: 7px;
  }
  .dshd-hist:first-child {
    border-top: 0;
    padding-top: 2px;
  }
}

@container dshd (max-width: 560px) {
  .dshd-cards {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .dshd-preview-meta,
  .dshd-head-meta {
    width: 100%;
    margin-left: 0;
  }
  .dshd-preview-meta {
    margin-top: 2px;
  }
}

@container dshd (max-width: 520px) {
  .dshd-shell {
    gap: 12px;
    padding-bottom: 16px;
  }
  .dshd-title {
    font-size: 18px;
  }
  .dshd-head {
    align-items: flex-start;
  }
  .dshd-head-actions {
    width: 100%;
  }
  .dshd-head-actions .dshd-btn-primary {
    margin-left: auto;
  }
  .dshd-layout {
    gap: 12px;
  }
  .dshd-card {
    padding: 13px;
  }
  .dshd-preview-card {
    padding: 11px 11px 12px;
  }
  .dshd-foot {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
}

/* Fallback por viewport para navegadores sin container queries. */
@media (max-width: 640px) {
  .dshd-layout {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'preview'
      'cards'
      'history'
      'perms';
    gap: 12px;
  }
  .dshd-cards {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
  .dshd-history {
    grid-template-columns: minmax(0, 1fr);
  }
  .dshd-history-fade {
    display: block;
  }
  .dshd-hist:nth-child(-n + 2) {
    border-top: 1px solid var(--dshd-border);
    padding-top: 7px;
  }
  .dshd-hist:first-child {
    border-top: 0;
    padding-top: 2px;
  }
  .dshd-shell {
    gap: 12px;
    padding-bottom: 16px;
  }
  .dshd-title {
    font-size: 18px;
  }
  .dshd-head {
    align-items: flex-start;
  }
  .dshd-head-actions {
    width: 100%;
  }
  .dshd-head-actions .dshd-btn-primary {
    margin-left: auto;
  }
  .dshd-card {
    padding: 13px;
  }
  .dshd-preview-card {
    padding: 11px 11px 12px;
  }
  .dshd-preview-meta,
  .dshd-head-meta {
    width: 100%;
    margin-left: 0;
  }
  .dshd-preview-meta {
    margin-top: 2px;
  }
  .dshd-foot {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dshd-root *,
  .dshd-root *::before,
  .dshd-root *::after {
    animation-duration: 0.001ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.001ms !important;
  }
}
`

    /* ------------------------------------------------------------------ *
     * Utilidades defensivas: el estado puede traer campos faltantes.      *
     * ------------------------------------------------------------------ */

    function asObject(value) {
      return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : undefined
    }

    function asString(value) {
      return typeof value === 'string' ? value : undefined
    }

    function asFinite(value) {
      if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
      if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
      }
      return undefined
    }

    const READY_WORDS = ['running', 'ready', 'active', 'ok', 'up', 'enabled', 'available', 'present']
    const IDLE_WORDS = ['stopped', 'idle', 'standby', 'starting', 'pending']
    const DOWN_WORDS = ['unavailable', 'missing', 'inactive', 'down', 'error', 'off', 'disabled', 'denied']

    /**
     * Booleano tolerante para `input.uinput`: acepta boolean, `{ ok: boolean }`
     * o una palabra de estado ("ok", "ready", "missing", "unavailable", ...).
     */
    function flagOf(value) {
      if (typeof value === 'boolean') return value
      const object = asObject(value)
      if (object !== undefined && typeof object.ok === 'boolean') return object.ok
      if (typeof value === 'string') {
        const word = value.trim().toLowerCase()
        if (READY_WORDS.includes(word)) return true
        if (IDLE_WORDS.includes(word) || DOWN_WORDS.includes(word)) return false
      }
      return undefined
    }

    /**
     * Estado del daemon de input (`input.daemon`): el Host manda
     * "running" | "stopped" | "unavailable" (o boolean en versiones viejas).
     * "stopped" es normal: el ydotoold privado arranca con el primer input.
     */
    function daemonStateOf(value) {
      if (typeof value === 'string') {
        const word = value.trim().toLowerCase()
        if (READY_WORDS.includes(word)) return 'ready'
        if (IDLE_WORDS.includes(word)) return 'idle'
        if (DOWN_WORDS.includes(word)) return 'unavailable'
        return undefined
      }
      const flag = flagOf(value)
      return flag === true ? 'ready' : flag === false ? 'unavailable' : undefined
    }

    function clampInterval(value) {
      const raw = asFinite(value) ?? DEFAULT_INTERVAL_MS
      return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.round(raw)))
    }

    function delay(ms) {
      return new Promise(resolve => setTimeout(resolve, ms))
    }

    function readBoot() {
      const raw = typeof globalThis !== 'undefined' ? globalThis.__DSH_DESKTOP__ : undefined
      return raw !== null && typeof raw === 'object' ? raw : {}
    }

    /* ------------------------------------------------------------------ *
     * i18n de respaldo (navigator.language) por si el asiento `t` falta.  *
     * ------------------------------------------------------------------ */

    function interpolate(template, params) {
      if (typeof template !== 'string') return ''
      if (params === undefined || params === null || typeof params !== 'object') return template
      return template.replace(/\{(\w+)\}/g, (match, name) => (
        params[name] === undefined || params[name] === null ? match : String(params[name])
      ))
    }

    function detectLanguage() {
      try {
        const nav = typeof navigator !== 'undefined' ? navigator : undefined
        const list = nav !== undefined && Array.isArray(nav.languages) ? nav.languages : undefined
        const first = list !== undefined && typeof list[0] === 'string' ? list[0] : nav?.language
        return typeof first === 'string' && /^es\b/i.test(first) ? 'es' : 'en'
      } catch {
        return 'en'
      }
    }

    let cachedFallbackT
    function fallbackT() {
      if (cachedFallbackT === undefined) {
        const dictionary = detectLanguage() === 'es' ? es : en
        cachedFallbackT = (key, params) => interpolate(dictionary[key] ?? en[key] ?? key, params)
      }
      return cachedFallbackT
    }

    /* ------------------------------------------------------------------ *
     * Clasificación de errores y textos asociados.                        *
     * ------------------------------------------------------------------ */

    function classifyStatus(status) {
      if (status === 401 || status === 403) return { kind: 'auth' }
      if (status === 404) return { kind: 'route' }
      return { kind: 'server', status }
    }

    function errorViewOf(error, t) {
      const kind = asString(error?.kind) ?? 'network'
      const status = asFinite(error?.status)
      if (kind === 'auth') {
        return { title: t('errorTitleAuth'), body: t('errAuth'), hint: undefined, action: 'reload' }
      }
      if (kind === 'route') {
        return { title: t('errorTitleRoute'), body: t('errNotFound'), hint: t('reloadHint'), action: 'reload' }
      }
      if (kind === 'server') {
        return {
          title: t('errorTitleServer'),
          body: t('errServer', { status: status === undefined ? '?' : String(status) }),
          hint: t('retryAuto'),
          action: 'retry',
        }
      }
      if (kind === 'bad') {
        return { title: t('errorTitleBad'), body: t('errBad'), hint: t('retryAuto'), action: 'retry' }
      }
      return { title: t('errorTitleNetwork'), body: t('errNetworkBody'), hint: t('retryAuto'), action: 'retry' }
    }

    function stateBannerBody(error, t) {
      const kind = asString(error?.kind) ?? 'network'
      if (kind === 'auth') return t('errAuth')
      if (kind === 'route') return t('errNotFound')
      return t('staleRetry')
    }

    function frameErrorText(error, t) {
      const kind = asString(error?.kind) ?? 'server'
      const status = asFinite(error?.status)
      if (kind === 'auth') return t('frameAuth')
      if (kind === 'network') return t('frameNetwork')
      return status === undefined ? t('frameFailed') : t('frameFailedStatus', { status: String(status) })
    }

    function controlErrorText(error, t) {
      const status = asFinite(error?.status)
      if (asString(error?.kind) === 'status') {
        return t('controlFailed', { status: status === undefined ? '?' : String(status) })
      }
      return t('controlFailedNet')
    }

    function permissionErrorText(error, t) {
      const kind = asString(error?.kind) ?? 'network'
      if (kind === 'gone') return t('permGone')
      if (kind === 'status') {
        const status = asFinite(error?.status)
        return t('permFailed', { status: status === undefined ? '?' : String(status) })
      }
      return t('permNetwork')
    }

    /* ------------------------------------------------------------------ *
     * Normalización del estado (tolerante a campos faltantes o viejos).  *
     * ------------------------------------------------------------------ */

    function intervalOf(snapshot, boot) {
      const config = asObject(asObject(snapshot)?.config)
      return clampInterval(
        asFinite(config?.frameIntervalMs)
        ?? asFinite(asObject(snapshot)?.frameIntervalMs)
        ?? asFinite(asObject(boot)?.intervalMs),
      )
    }

    function versionOf(snapshot, boot) {
      const raw = asString(asObject(snapshot)?.version) ?? asString(asObject(boot)?.version)
      if (raw === undefined) return undefined
      const trimmed = raw.trim().replace(/^v/i, '')
      return trimmed === '' ? undefined : trimmed
    }

    function activeInfo(raw) {
      const active = asObject(raw)
      if (active === undefined) return undefined
      const app = asString(active.app) ?? asString(active.class)
      const title = asString(active.title)
      const id = asString(active.id) ?? (typeof active.id === 'number' && Number.isFinite(active.id) ? `0x${active.id.toString(16)}` : undefined)
      const workspace = asFinite(active.workspace) ?? asString(active.workspace)
      const width = asFinite(active.width)
      const height = asFinite(active.height)
      if (app === undefined && title === undefined && id === undefined && workspace === undefined) return undefined
      return { app, title, id, workspace, width, height }
    }

    function screenInfo(raw) {
      const screen = asObject(raw)
      if (screen === undefined) return undefined
      const monitors = Array.isArray(screen.monitors)
        ? screen.monitors.map(asObject).filter(item => item !== undefined)
        : []
      const focused = monitors.find(item => item.focused === true) ?? monitors[0]
      const name = asString(focused?.name) ?? asString(screen.name)
      const width = asFinite(focused?.width) ?? asFinite(screen.width)
      const height = asFinite(focused?.height) ?? asFinite(screen.height)
      if (name === undefined && width === undefined && height === undefined && monitors.length === 0) return undefined
      return { name, width, height, count: monitors.length }
    }

    function actionInfo(raw) {
      const item = asObject(raw)
      if (item === undefined) return undefined
      const action = asString(item.action) ?? ''
      const detail = asString(item.detail) ?? ''
      const ok = typeof item.ok === 'boolean' ? item.ok : undefined
      const ts = asFinite(item.ts)
      if (action === '' && detail === '' && ts === undefined) return undefined
      return { action, detail, ok, ts }
    }

    function historyInfo(raw) {
      if (!Array.isArray(raw)) return []
      const items = []
      for (const entry of raw) {
        const item = actionInfo(entry)
        if (item !== undefined) items.push(item)
      }
      items.sort((left, right) => (right.ts ?? -1) - (left.ts ?? -1))
      return items.slice(0, MAX_HISTORY)
    }

    function scopeOf(raw) {
      if (raw === 'persistent' || raw === 'always' || raw === 'saved' || raw === 'global') return 'persistent'
      if (raw === 'session' || raw === 'agent' || raw === 'once') return 'session'
      return undefined
    }

    function permissionsInfo(raw) {
      if (!Array.isArray(raw)) return []
      const groups = new Map()
      for (const entry of raw) {
        const source = asObject(entry)
        if (source === undefined) continue
        const key = asString(source.key) ?? asString(source.app) ?? asString(source.id)
        if (key === undefined || key === '') continue
        const name = asString(source.name) ?? key
        const exe = asString(source.exe) ?? asString(source.path)
        const decisionRaw = asString(source.decision)
        const decision = decisionRaw === 'allow' || decisionRaw === 'deny' ? decisionRaw : undefined
        const scope = scopeOf(asString(source.scope))
        let group = groups.get(key)
        if (group === undefined) {
          group = { key, name, exe: undefined, entries: [] }
          groups.set(key, group)
        }
        if (group.name === key && name !== key) group.name = name
        if (group.exe === undefined && exe !== undefined) group.exe = exe
        group.entries.push({ decision, scope })
      }
      return Array.from(groups.values())
        .map(group => {
          const decisions = []
          const scopes = []
          for (const entry of group.entries) {
            if (entry.decision !== undefined && !decisions.includes(entry.decision)) decisions.push(entry.decision)
            if (entry.scope !== undefined && !scopes.includes(entry.scope)) scopes.push(entry.scope)
          }
          return {
            key: group.key,
            name: group.name,
            exe: group.exe,
            decisions,
            scopes,
            denyOnly: decisions.length === 1 && decisions[0] === 'deny',
          }
        })
        .sort((left, right) => left.name.localeCompare(right.name))
    }

    function consentNoteOf(configRaw) {
      const config = asObject(configRaw)
      if (config === undefined) return undefined
      const approval = asString(config.approval)
      const appAccess = asString(config.appAccess)
      if (approval === 'all') return 'approvalAll'
      if (approval === 'none') return 'approvalNone'
      if (appAccess === 'autonomous') return 'autonomous'
      return undefined
    }

    function mergeControl(previous, data, action) {
      const before = asObject(previous) ?? {}
      const payload = asObject(data)
      if (payload !== undefined) {
        const looksFull = ['active', 'screen', 'input', 'history', 'permissions', 'config', 'lastAction', 'capture', 'version']
          .some(key => key in payload)
        if (looksFull) return payload
        if (typeof payload.paused === 'boolean') {
          return {
            ...before,
            paused: payload.paused,
            pausedBy: 'pausedBy' in payload ? payload.pausedBy : (payload.paused ? (before.pausedBy ?? 'panel') : null),
          }
        }
      }
      return {
        ...before,
        paused: action === 'pause',
        pausedBy: action === 'pause' ? 'panel' : null,
      }
    }

    /* ------------------------------------------------------------------ *
     * Formatos de tiempo.                                                 *
     * ------------------------------------------------------------------ */

    function relativeTime(ts, now, t) {
      const diff = Math.max(0, now - ts)
      if (diff < 1000) return t('justNow')
      const seconds = Math.floor(diff / 1000)
      if (seconds < 60) return t('secondsAgo', { n: seconds })
      const minutes = Math.floor(seconds / 60)
      if (minutes < 60) return t('minutesAgo', { n: minutes })
      const hours = Math.floor(minutes / 60)
      if (hours < 24) return t('hoursAgo', { n: hours })
      return t('daysAgo', { n: Math.floor(hours / 24) })
    }

    function isoTime(ts) {
      try {
        return new Date(ts).toISOString()
      } catch {
        return undefined
      }
    }

    function absoluteTime(ts) {
      try {
        return new Date(ts).toLocaleString()
      } catch {
        return undefined
      }
    }

    /* ------------------------------------------------------------------ *
     * Iconos SVG inline (sin emojis, sin dependencias).                   *
     * ------------------------------------------------------------------ */

    const ICONS = {
      monitor: [
        ['rect', { x: 3, y: 4, width: 18, height: 13, rx: 2 }],
        ['path', { d: 'M8 20h8M12 17v3' }],
      ],
      image: [
        ['rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
        ['circle', { cx: 8.5, cy: 9.5, r: 1.6 }],
        ['path', { d: 'm21 15-5-5L5 20' }],
      ],
      window: [
        ['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }],
        ['path', { d: 'M3 9h18' }],
        ['path', { d: 'M6.5 7h.01M9 7h.01' }],
      ],
      activity: [
        ['path', { d: 'M3 12h4l2.5-7 4.5 14 2.5-7H21' }],
      ],
      keyboard: [
        ['rect', { x: 2.5, y: 6, width: 19, height: 12, rx: 2 }],
        ['path', { d: 'M6.5 9.5h.01M10 9.5h.01M13.5 9.5h.01M17 9.5h.01' }],
        ['path', { d: 'M6.5 12.5h.01M10 12.5h.01M13.5 12.5h.01M17 12.5h.01' }],
        ['path', { d: 'M8 15.5h8' }],
      ],
      clock: [
        ['circle', { cx: 12, cy: 12, r: 9 }],
        ['path', { d: 'M12 7.5V12l3.2 1.9' }],
      ],
      shield: [
        ['path', { d: 'M12 3 5 6v5.6c0 4.3 2.9 7.3 7 8.9 4.1-1.6 7-4.6 7-8.9V6z' }],
        ['path', { d: 'm9.2 11.8 2 2 3.6-3.8' }],
      ],
      info: [
        ['circle', { cx: 12, cy: 12, r: 9 }],
        ['path', { d: 'M12 11v5' }],
        ['path', { d: 'M12 7.8h.01' }],
      ],
      alert: [
        ['path', { d: 'M12 4 21 19H3z' }],
        ['path', { d: 'M12 9.5v4' }],
        ['path', { d: 'M12 16.6h.01' }],
      ],
      check: [
        ['circle', { cx: 12, cy: 12, r: 9 }],
        ['path', { d: 'm8.3 12.3 2.6 2.6 4.8-5.2' }],
      ],
      x: [
        ['circle', { cx: 12, cy: 12, r: 9 }],
        ['path', { d: 'm9 9 6 6M15 9l-6 6' }],
      ],
      pause: [
        ['rect', { x: 8, y: 6, width: 3, height: 12, rx: 1, fill: 'currentColor', stroke: 'none' }],
        ['rect', { x: 13, y: 6, width: 3, height: 12, rx: 1, fill: 'currentColor', stroke: 'none' }],
      ],
      stop: [
        ['rect', { x: 7, y: 7, width: 10, height: 10, rx: 2, fill: 'currentColor', stroke: 'none' }],
      ],
      play: [
        ['path', { d: 'M8.5 5.8v12.4L19 12z', fill: 'currentColor', stroke: 'none' }],
      ],
      refresh: [
        ['path', { d: 'M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8' }],
        ['path', { d: 'M21 3v5h-5' }],
      ],
      reask: [
        ['path', { d: 'M3 12a9 9 0 1 0 9-9c-2.52 0-4.93 1-6.74 2.74L3 8' }],
        ['path', { d: 'M3 3v5h5' }],
      ],
      trash: [
        ['path', { d: 'M4 7h16' }],
        ['path', { d: 'M9 7V5.2A1.2 1.2 0 0 1 10.2 4h3.6A1.2 1.2 0 0 1 15 5.2V7' }],
        ['path', { d: 'm6.2 7 .9 11.9A1.3 1.3 0 0 0 8.4 20h7.2a1.3 1.3 0 0 0 1.3-1.1L17.8 7' }],
        ['path', { d: 'M10 11v5M14 11v5' }],
      ],
    }

    function Icon(props) {
      const name = typeof props?.name === 'string' ? props.name : 'info'
      const size = typeof props?.size === 'number' ? props.size : 16
      const parts = ICONS[name] ?? ICONS.info
      const className = typeof props?.className === 'string' ? props.className : undefined
      return h('svg', {
        className,
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: typeof props?.strokeWidth === 'number' ? props.strokeWidth : 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
      }, parts.map((part, index) => h(part[0], { key: index, ...part[1] })))
    }

    /** Icono del panel: monitor con cursor rojo (mismo gesto que la barra lateral). */
    function DesktopGlyph(props) {
      const size = typeof props?.size === 'number' ? props.size : 18
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      },
        h('rect', { x: 2.6, y: 3.6, width: 18.8, height: 13.8, rx: 2.2, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7 }),
        h('path', { d: 'M9 20.4h6M12 17.4v3', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' }),
        h('path', { d: 'M11.1 7.1 16 11.5l-2.5.4 1.7 3.1-1.6.8-1.6-3.1-1.6 1.5z', fill: '#F24848' }),
      )
    }

    /* ------------------------------------------------------------------ *
     * Componentes chicos.                                                 *
     * ------------------------------------------------------------------ */

    function CardHead(props) {
      const children = props?.children
      const hasMeta = children !== undefined && children !== null && (!Array.isArray(children) || children.length > 0)
      return h('div', { className: 'dshd-card-head' },
        props?.icon === undefined ? null : h(Icon, { name: props.icon, size: 14, className: 'dshd-card-icon' }),
        h('h2', { className: 'dshd-card-title', id: props?.id }, props?.title),
        hasMeta ? h('div', { className: typeof props?.metaClass === 'string' ? props.metaClass : 'dshd-head-meta' }, children) : null)
    }

    function Skeleton(props) {
      const widths = Array.isArray(props?.widths) ? props.widths : ['70%', '45%']
      return h('div', { className: 'dshd-skel', 'aria-hidden': 'true' },
        widths.map((width, index) => h('span', {
          key: index,
          className: 'dshd-skel-line',
          style: { width: typeof width === 'string' ? width : '60%' },
        })))
    }

    function EmptyBlock(props) {
      return h('div', { className: props?.className === undefined ? 'dshd-empty' : `dshd-empty ${props.className}` },
        props?.icon === undefined ? null : h(Icon, { name: props.icon, size: 15 }),
        h('div', { className: 'dshd-empty-main' },
          h('div', { className: 'dshd-empty-title' }, props?.title),
          props?.hint === undefined || props.hint === null ? null : h('div', { className: 'dshd-empty-hint' }, props.hint)))
    }

    function StateChip(props) {
      const tone = props?.tone ?? 'muted'
      return h('span', { className: 'dshd-state', 'data-tone': tone },
        h('span', { className: 'dshd-dot', 'data-tone': tone, 'aria-hidden': 'true' }),
        props?.label)
    }

    function RelativeTime(props) {
      const ts = asFinite(props?.ts)
      if (ts === undefined) return null
      return h('time', {
        className: typeof props?.className === 'string' ? props.className : 'dshd-ago',
        dateTime: isoTime(ts),
        title: absoluteTime(ts),
      }, relativeTime(ts, Number.isFinite(props?.now) ? props.now : Date.now(), props.t))
    }

    function Banner(props) {
      const tone = props?.tone ?? 'bad'
      return h('div', { className: 'dshd-banner', 'data-tone': tone, role: props?.role },
        h(Icon, { name: props?.icon ?? 'alert', size: 15, className: 'dshd-banner-icon' }),
        h('div', { className: 'dshd-banner-body' },
          props?.title === undefined || props.title === null ? null : h('span', { className: 'dshd-banner-title' }, props.title),
          props?.body === undefined || props.body === null ? null : h('span', { className: 'dshd-banner-text' }, props.body)))
    }

    /* ------------------------------------------------------------------ *
     * Panel principal.                                                    *
     * ------------------------------------------------------------------ */

    function DesktopPanel(props) {
      const t = typeof props?.t === 'function' ? props.t : fallbackT()
      const boot = readBoot()
      const token = typeof boot.token === 'string' ? boot.token : ''

      const [snapshot, setSnapshot] = React.useState(undefined)
      const [stateError, setStateError] = React.useState(undefined)
      const [frameUrl, setFrameUrl] = React.useState(undefined)
      const [frameAt, setFrameAt] = React.useState(undefined)
      const [frameError, setFrameError] = React.useState(undefined)
      const [refreshing, setRefreshing] = React.useState(false)
      const [controlling, setControlling] = React.useState(undefined)
      const [controlError, setControlError] = React.useState(undefined)
      const [permBusy, setPermBusy] = React.useState(undefined)
      const [permError, setPermError] = React.useState(undefined)
      const [confirmReset, setConfirmReset] = React.useState(false)
      const [now, setNow] = React.useState(() => Date.now())

      const frameUrlRef = React.useRef(undefined)
      const apiRef = React.useRef({ refresh: undefined })
      const refreshRef = React.useRef(null)
      const clearAllRef = React.useRef(null)
      const confirmCancelRef = React.useRef(null)

      const intervalMs = intervalOf(snapshot, boot)

      /* Reloj para "hace Xs". */
      React.useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [])

      /* Autolimpieza de errores de acción. */
      React.useEffect(() => {
        if (controlError === undefined) return undefined
        const timer = setTimeout(() => setControlError(undefined), ERROR_LIFETIME_MS)
        return () => clearTimeout(timer)
      }, [controlError])

      React.useEffect(() => {
        if (permError === undefined) return undefined
        const timer = setTimeout(() => setPermError(undefined), ERROR_LIFETIME_MS)
        return () => clearTimeout(timer)
      }, [permError])

      /* Al abrir la confirmación de limpieza, el foco va a Cancelar. */
      React.useEffect(() => {
        if (!confirmReset) return
        const node = confirmCancelRef.current
        if (node !== null && typeof node?.focus === 'function') node.focus()
      }, [confirmReset])

      /* Revocar el blob URL vigente solo al desmontar (no al reiniciar el polling). */
      React.useEffect(() => () => {
        if (frameUrlRef.current !== undefined) {
          try {
            URL.revokeObjectURL(frameUrlRef.current)
          } catch {
            // el entorno ya puede haber liberado el blob
          }
          frameUrlRef.current = undefined
        }
      }, [])

      /* Polling: state + frame con el mismo reloj; pausa cuando la pestaña está oculta. */
      React.useEffect(() => {
        if (token === '') return undefined
        let alive = true
        let stateBusy = false
        let frameBusy = false
        let timer
        const inflight = new Set()

        const schedule = () => {
          if (!alive) return
          clearTimeout(timer)
          timer = setTimeout(loop, intervalMs)
        }

        // Cada pedido tiene su AbortController: un timeout evita quedar colgado
        // con un Host que no responde (y cubre también la lectura del cuerpo),
        // y el cleanup del efecto aborta lo que siga en vuelo al desmontar.
        const withTimeout = async run => {
          const controller = new AbortController()
          inflight.add(controller)
          const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
          try {
            return await run(controller.signal)
          } finally {
            clearTimeout(timeout)
            inflight.delete(controller)
          }
        }

        const refreshState = async () => {
          if (stateBusy) return
          stateBusy = true
          try {
            await withTimeout(async signal => {
              const response = await fetch('/dsh-desktop/state', {
                method: 'GET',
                headers: { 'x-dsh-desktop-token': token },
                cache: 'no-store',
                signal,
              })
              if (!alive) return
              if (!response.ok) {
                setStateError(classifyStatus(response.status))
                return
              }
              let data
              try {
                data = await response.json()
              } catch {
                if (alive) setStateError({ kind: 'bad' })
                return
              }
              if (!alive) return
              if (data === null || typeof data !== 'object' || Array.isArray(data)) {
                setStateError({ kind: 'bad' })
                return
              }
              setSnapshot(data)
              setStateError(undefined)
            })
          } catch (cause) {
            if (!alive) return
            // Timeout o corte de red; el AbortError del timeout cae acá porque
            // el desmontaje ya salió por `!alive`.
            setStateError({ kind: 'network' })
          } finally {
            stateBusy = false
          }
        }

        const refreshFrame = async () => {
          if (frameBusy) return
          frameBusy = true
          try {
            await withTimeout(async signal => {
              const response = await fetch('/dsh-desktop/frame', {
                method: 'GET',
                headers: { 'x-dsh-desktop-token': token },
                cache: 'no-store',
                signal,
              })
              if (!alive) return
              if (response.status === 404) {
                // Sin captura todavía: placeholder limpio. Si ya teníamos un
                // frame, se conserva y se marca desactualizado.
                if (frameUrlRef.current !== undefined) setFrameError({ kind: 'server', status: 404 })
                else setFrameError(undefined)
                return
              }
              if (!response.ok) {
                setFrameError({ kind: response.status === 401 || response.status === 403 ? 'auth' : 'server', status: response.status })
                return
              }
              const contentType = typeof response.headers?.get === 'function' ? (response.headers.get('content-type') ?? '') : ''
              const blob = await response.blob()
              if (!alive) return
              if (blob.size === 0 || (contentType !== '' && !/^image\//i.test(contentType))) {
                setFrameError({ kind: 'server', status: response.status })
                return
              }
              const nextUrl = URL.createObjectURL(blob)
              const previous = frameUrlRef.current
              frameUrlRef.current = nextUrl
              setFrameUrl(nextUrl)
              setFrameAt(Date.now())
              setFrameError(undefined)
              if (previous !== undefined && previous !== nextUrl) URL.revokeObjectURL(previous)
            })
          } catch (cause) {
            if (!alive) return
            // Timeout o corte de red; el desmontaje ya salió por `!alive`.
            setFrameError({ kind: 'network' })
          } finally {
            frameBusy = false
          }
        }

        const refresh = async () => {
          await Promise.allSettled([refreshState(), refreshFrame()])
        }

        const loop = async () => {
          if (!alive) return
          if (typeof document !== 'undefined' && document.hidden) {
            schedule()
            return
          }
          clearTimeout(timer)
          await refresh()
          schedule()
        }

        const onVisibility = () => {
          if (typeof document === 'undefined' || document.hidden) return
          clearTimeout(timer)
          loop()
        }

        apiRef.current.refresh = refresh
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('visibilitychange', onVisibility)
        }
        loop()

        return () => {
          alive = false
          clearTimeout(timer)
          for (const controller of inflight) {
            try {
              controller.abort()
            } catch {
              // el entorno ya puede haber abortado el pedido
            }
          }
          inflight.clear()
          apiRef.current.refresh = undefined
          if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
            document.removeEventListener('visibilitychange', onVisibility)
          }
        }
      }, [token, intervalMs])

      /* Acciones ------------------------------------------------------- */

      const onRefresh = React.useCallback(async () => {
        const refresh = apiRef.current.refresh
        if (typeof refresh !== 'function' || refreshing) return
        setRefreshing(true)
        setControlError(undefined)
        try {
          await Promise.all([refresh(), delay(REFRESH_MIN_MS)])
        } catch {
          // refresh() registra sus propios errores de estado y captura
        } finally {
          setRefreshing(false)
        }
      }, [refreshing])

      const onControl = React.useCallback(async action => {
        if (token === '' || controlling !== undefined) return
        if (action !== 'pause' && action !== 'resume') return
        setControlling(action)
        setControlError(undefined)
        try {
          const response = await fetch('/dsh-desktop/control', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-dsh-desktop-token': token },
            cache: 'no-store',
            body: JSON.stringify({ action }),
          })
          let data
          try {
            data = await response.json()
          } catch {
            data = undefined
          }
          if (!response.ok) {
            setControlError({ kind: 'status', status: response.status })
            return
          }
          setSnapshot(previous => mergeControl(previous, data, action))
          const refresh = apiRef.current.refresh
          if (typeof refresh === 'function') refresh()
        } catch {
          setControlError({ kind: 'network' })
        } finally {
          setControlling(undefined)
        }
      }, [token, controlling])

      const onPermissions = React.useCallback(async payload => {
        if (token === '' || permBusy !== undefined) return false
        const body = asObject(payload)
        if (body === undefined) return false
        const action = asString(body.action)
        if (action !== 'revoke' && action !== 'reset') return false
        const appKey = asString(body.app)
        if (action === 'revoke' && (appKey === undefined || appKey === '')) return false
        setPermBusy(action === 'reset' ? 'reset' : appKey)
        setPermError(undefined)
        try {
          const response = await fetch('/dsh-desktop/permissions', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-dsh-desktop-token': token },
            cache: 'no-store',
            body: JSON.stringify(action === 'reset' ? { action: 'reset' } : { action: 'revoke', app: appKey }),
          })
          let data
          try {
            data = await response.json()
          } catch {
            data = undefined
          }
          if (action === 'revoke' && response.status === 404) {
            setPermError({ kind: 'gone' })
            const refresh = apiRef.current.refresh
            if (typeof refresh === 'function') refresh()
            return false
          }
          if (!response.ok) {
            setPermError({ kind: 'status', status: response.status })
            return false
          }
          // El Host puede devolver la lista pelada, `{apps:[...]}` (v2) o
          // `{permissions:[...]}`; si no coincide nada, el refresh de abajo manda.
          if (Array.isArray(data)) {
            const list = data
            setSnapshot(previous => ({ ...(asObject(previous) ?? {}), permissions: list }))
          } else if (asObject(data) !== undefined) {
            const payloadObject = asObject(data)
            const looksFull = ['active', 'screen', 'input', 'history', 'lastAction', 'capture', 'config', 'version']
              .some(key => key in payloadObject)
            if (looksFull) setSnapshot(payloadObject)
            else if (Array.isArray(payloadObject.apps)) {
              const list = payloadObject.apps
              setSnapshot(previous => ({ ...(asObject(previous) ?? {}), permissions: list }))
            } else if (Array.isArray(payloadObject.permissions)) {
              const list = payloadObject.permissions
              setSnapshot(previous => ({ ...(asObject(previous) ?? {}), permissions: list }))
            }
          }
          const refresh = apiRef.current.refresh
          if (typeof refresh === 'function') refresh()
          return true
        } catch {
          setPermError({ kind: 'network' })
          return false
        } finally {
          setPermBusy(undefined)
        }
      }, [token, permBusy])

      const onClearAllClick = () => {
        if (permissions.length === 0 || permBusy !== undefined) return
        setPermError(undefined)
        setConfirmReset(true)
      }

      const onCancelReset = () => {
        setConfirmReset(false)
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const node = clearAllRef.current
            if (node !== null && typeof node?.focus === 'function') node.focus()
          })
        }
      }

      const onDeleteAll = async () => {
        const ok = await onPermissions({ action: 'reset' })
        if (!ok) return
        setConfirmReset(false)
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            const node = refreshRef.current
            if (node !== null && typeof node?.focus === 'function') node.focus()
          })
        }
      }

      const onRevoke = appKey => {
        if (typeof appKey !== 'string' || appKey === '') return
        onPermissions({ action: 'revoke', app: appKey })
      }

      /* Derivados ------------------------------------------------------ */

      const loaded = snapshot !== undefined
      const paused = asObject(snapshot)?.paused === true
      const stateErrorKind = asString(stateError?.kind)
      const status = token === ''
        ? 'offline'
        : stateErrorKind !== undefined
          ? 'offline'
          : loaded
            ? (paused ? 'paused' : 'live')
            : 'connecting'
      const pillTone = status === 'live' ? 'ok' : status === 'paused' ? 'warn' : status === 'offline' ? 'bad' : 'muted'
      const authError = stateErrorKind === 'auth'
      const pillLabel = status === 'live'
        ? t('live')
        : status === 'paused'
          ? t('paused')
          : status === 'connecting'
            ? t('connecting')
            : authError ? t('offlineAuth') : t('offline')
      const liveText = status === 'live'
        ? t('statusLive')
        : status === 'paused'
          ? t('statusPaused')
          : status === 'connecting'
            ? t('statusConnecting')
            : authError ? t('statusOfflineAuth') : t('statusOffline')

      const version = versionOf(snapshot, boot)
      const activeView = activeInfo(snapshot?.active)
      const screenView = screenInfo(snapshot?.screen)
      const inputStatus = asObject(snapshot?.input)
      const uinput = flagOf(inputStatus?.uinput)
      const daemonState = daemonStateOf(inputStatus?.daemon)
      const inputHintRaw = asString(inputStatus?.hint)
      const localizeInputHint = (raw, fallback) => {
        if (raw === undefined || raw.trim() === '') return fallback
        if (/starts on the first click/i.test(raw)) return t('inputHintDaemon')
        if (/not installed or not on PATH/i.test(raw)) return t('inputHintMissingTools')
        if (/no read\/write access|is missing|^missing |device not present|kernel module/i.test(raw)) return t('inputHintUinput')
        // Un hint que el Host manda en inglés y no reconocemos no se filtra
        // crudo a la interfaz: cae al hint localizado (o a nada si el estado
        // no requiere ninguno).
        return fallback
      }
      const lastView = actionInfo(snapshot?.lastAction)
      const history = historyInfo(snapshot?.history)
      const permissions = permissionsInfo(snapshot?.permissions)
      const consentNote = consentNoteOf(snapshot?.config)

      const controlBusy = controlling !== undefined
      const controlLabel = controlling === 'pause'
        ? t('stopBusy')
        : controlling === 'resume'
          ? t('resumeBusy')
          : paused
            ? t('resume')
            : t('stop')
      const controlIcon = paused ? 'play' : 'pause'
      const controlDisabled = controlBusy || snapshot === undefined

      const loading = snapshot === undefined && stateErrorKind === undefined && token !== ''
      const fallbackHint = uinput === false
        ? t('inputHintUinput')
        : daemonState === 'unavailable'
          ? t('inputHintDaemon')
          : undefined
      const inputHint = localizeInputHint(inputHintRaw, fallbackHint)

      const reloadPage = () => {
        try {
          if (typeof location !== 'undefined' && typeof location.reload === 'function') location.reload()
        } catch {
          // sin window/location no hay nada que recargar
        }
      }

      /* Bloques de render ---------------------------------------------- */

      const renderHead = () => h('header', { className: 'dshd-head' },
        h('div', { className: 'dshd-head-id' },
          h('span', { className: 'dshd-glyph', 'aria-hidden': 'true' }, h(DesktopGlyph, { size: 22 })),
          h('div', { className: 'dshd-head-text' },
            h('h1', { className: 'dshd-title' }, t('title')),
            h('p', { className: 'dshd-kicker' }, t('kicker')))),
        h('div', { className: 'dshd-head-actions' },
          h('span', { className: 'dshd-pill', 'data-state': status, title: liveText },
            h('span', { className: 'dshd-dot', 'data-tone': pillTone, 'aria-hidden': 'true' }),
            h('span', null, pillLabel)),
          h('button', {
            type: 'button',
            ref: refreshRef,
            className: 'dshd-btn dshd-btn-ghost dshd-btn-icon',
            onClick: onRefresh,
            disabled: refreshing || token === '',
            'aria-label': t('refreshAria'),
            title: t('refreshAria'),
            'aria-busy': refreshing ? 'true' : undefined,
          }, h(Icon, { name: 'refresh', size: 15, className: refreshing ? 'dshd-spin' : undefined })),
          h('button', {
            type: 'button',
            className: 'dshd-btn dshd-btn-primary',
            onClick: () => onControl(paused ? 'resume' : 'pause'),
            disabled: controlDisabled,
            title: paused ? t('resumeScope') : t('stopScope'),
            'aria-busy': controlBusy ? 'true' : undefined,
          },
            h(Icon, { name: controlIcon, size: 12 }),
            h('span', null, controlLabel))))

      const renderBanners = () => {
        const banners = []
        if (loaded && paused) {
          banners.push(h(Banner, {
            key: 'paused',
            tone: 'warn',
            icon: 'pause',
            title: t('pausedTitle'),
            body: t('pausedBody'),
          }))
        }
        if (loaded && stateErrorKind !== undefined) {
          const view = errorViewOf(stateError, t)
          banners.push(h(Banner, {
            key: 'state',
            tone: 'bad',
            icon: 'alert',
            role: 'alert',
            title: view.title,
            body: stateBannerBody(stateError, t),
          }))
        }
        if (controlError !== undefined) {
          banners.push(h(Banner, {
            key: 'control',
            tone: 'bad',
            icon: 'alert',
            role: 'alert',
            body: controlErrorText(controlError, t),
          }))
        }
        return banners.length === 0 ? null : h(React.Fragment, null, banners)
      }

      const renderPreview = () => {
        // La vista previa es el frame de la pantalla que sirve /frame, así que
        // sus metadatos son los de la pantalla enfocada y la frescura del frame;
        // la última captura de la tool se ve en "Última acción".
        const meta = [
          h('span', { key: 'kind', className: 'dshd-chip' },
            h('span', { className: 'dshd-dot', 'data-tone': 'accent', 'aria-hidden': 'true' }),
            t('captureScreen')),
        ]
        if (screenView !== undefined) {
          if (screenView.name !== undefined) {
            meta.push(h('span', { key: 'monitor', className: 'dshd-chip' }, screenView.name))
          }
          if (screenView.width !== undefined && screenView.height !== undefined) {
            meta.push(h('span', { key: 'dims', className: 'dshd-chip dshd-mono' }, `${Math.round(screenView.width)} × ${Math.round(screenView.height)}`))
          }
        }
        if (frameAt !== undefined) {
          meta.push(h(RelativeTime, { key: 'ts', ts: frameAt, now, t, className: 'dshd-meta-ago' }))
        }
        if (frameError !== undefined && frameUrl !== undefined) {
          meta.push(h('span', {
            key: 'stale',
            className: 'dshd-chip',
            'data-tone': 'warn',
            title: frameErrorText(frameError, t),
          }, t('stalePreview')))
        }
        const stage = frameUrl !== undefined
          ? h('img', {
              className: 'dshd-shot',
              src: frameUrl,
              alt: t('previewAlt'),
              draggable: false,
              decoding: 'async',
            })
          : h('div', { className: 'dshd-stage-empty' },
              h('span', { className: 'dshd-stage-empty-icon', 'aria-hidden': 'true' },
                h(Icon, { name: frameError !== undefined ? 'alert' : 'monitor', size: 24 })),
              h('p', { className: 'dshd-stage-empty-title' },
                frameError !== undefined ? t('frameFailed') : t('waitingTitle')),
              h('p', { className: 'dshd-stage-empty-sub' },
                frameError !== undefined ? frameErrorText(frameError, t) : t('waitingBody')))
        return h('section', { className: 'dshd-card dshd-preview-card', 'aria-labelledby': 'dshd-preview-title' },
          h(CardHead, {
            icon: 'image',
            title: t('preview'),
            id: 'dshd-preview-title',
            metaClass: 'dshd-preview-meta',
          }, meta.length === 0 ? null : meta),
          h('div', { className: 'dshd-stage-wrap' },
            h('div', { className: 'dshd-stage' }, stage)))
      }

      const renderActiveCard = () => {
        let body
        if (loading) {
          body = h(Skeleton, { widths: ['48%', '82%', '38%'] })
        } else if (activeView === undefined) {
          body = h(EmptyBlock, { icon: 'window', title: t('noActive') })
        } else {
          const chips = []
          if (activeView.workspace !== undefined) {
            chips.push(h('span', {
              key: 'ws',
              className: 'dshd-chip',
              title: t('wsTitle', { n: String(activeView.workspace) }),
            }, `ws ${activeView.workspace}`))
          }
          if (activeView.id !== undefined) {
            chips.push(h('span', { key: 'id', className: 'dshd-chip dshd-mono', title: t('windowIdTitle') }, activeView.id))
          }
          if (activeView.width !== undefined && activeView.height !== undefined) {
            chips.push(h('span', {
              key: 'geom',
              className: 'dshd-chip dshd-mono',
              title: t('geometryTitle'),
            }, `${Math.round(activeView.width)} × ${Math.round(activeView.height)}`))
          }
          const initial = (activeView.app ?? activeView.title ?? '?').trim().charAt(0).toUpperCase() || '?'
          body = h('div', { className: 'dshd-window' },
            h('div', { className: 'dshd-window-top' },
              h('span', { className: 'dshd-app-badge', 'aria-hidden': 'true' }, initial),
              h('div', { className: 'dshd-window-names' },
                h('span', { className: 'dshd-app-name', title: activeView.app ?? undefined }, activeView.app ?? t('unknownApp')),
                activeView.title === undefined ? null : h('span', { className: 'dshd-app-title', title: activeView.title }, activeView.title))),
            chips.length === 0 ? null : h('div', { className: 'dshd-meta-row' }, chips))
        }
        return h('section', { className: 'dshd-card', 'aria-labelledby': 'dshd-active-title' },
          h(CardHead, { icon: 'window', title: t('activeWindow'), id: 'dshd-active-title' }),
          body)
      }

      const actionLabel = action => action === 'pause' ? t('actionPause') : action === 'resume' ? t('actionResume') : (action === '' ? t('unknown') : action)
      const detailLabel = detail => {
        if (detail === 'from panel') return t('fromPanel')
        if (detail === 'paused by user') return t('pausedByUser')
        if (detail === 'aborted') return t('aborted')
        return detail
      }

      const renderLastCard = () => {
        let body
        if (loading) {
          body = h(Skeleton, { widths: ['42%', '70%'] })
        } else if (lastView === undefined) {
          body = h(EmptyBlock, { icon: 'activity', title: t('noActions') })
        } else {
          const tone = lastView.ok === true ? 'ok' : lastView.ok === false ? 'bad' : 'muted'
          const label = lastView.ok === true ? t('ok') : lastView.ok === false ? t('failed') : t('unknown')
          body = h('div', { className: 'dshd-last' },
            h('div', { className: 'dshd-last-top' },
              h('span', { className: 'dshd-code', title: lastView.action === '' ? undefined : lastView.action }, actionLabel(lastView.action)),
              h(StateChip, { tone, label }),
              h(RelativeTime, { ts: lastView.ts, now, t })),
            lastView.detail === '' ? null : h('p', { className: 'dshd-last-detail', title: lastView.detail }, detailLabel(lastView.detail)))
        }
        return h('section', { className: 'dshd-card', 'aria-labelledby': 'dshd-last-title' },
          h(CardHead, { icon: 'activity', title: t('lastAction'), id: 'dshd-last-title' }),
          body)
      }

      const renderInputCard = () => {
        let body
        if (loading) {
          body = h(Skeleton, { widths: ['58%', '44%'] })
        } else {
          const uinputView = uinput === true
            ? { tone: 'ok', value: t('uinputReady') }
            : uinput === false
              ? { tone: 'bad', value: t('uinputMissing') }
              : { tone: 'muted', value: t('inputUnknown') }
          const daemonView = daemonState === 'ready'
            ? { tone: 'ok', value: t('daemonReady') }
            : daemonState === 'idle'
              ? { tone: 'muted', value: t('daemonStopped') }
              : daemonState === 'unavailable'
                ? { tone: 'bad', value: t('daemonUnavailable') }
                : { tone: 'muted', value: t('inputUnknown') }
          const rows = [
            { key: 'uinput', name: t('uinputLabel'), title: t('uinputTitle'), view: uinputView },
            { key: 'daemon', name: t('daemonLabel'), title: t('daemonTitle'), view: daemonView },
          ].map(row => h('div', { key: row.key, className: 'dshd-input-row', title: row.title },
            h('span', { className: 'dshd-dot', 'data-tone': row.view.tone, 'aria-hidden': 'true' }),
            h('span', { className: 'dshd-input-name' }, row.name),
            h('span', { className: 'dshd-input-val', 'data-tone': row.view.tone }, row.view.value)))
          const known = uinput !== undefined || daemonState !== undefined
          body = h('div', { className: 'dshd-input' },
            known ? rows : h(EmptyBlock, { icon: 'keyboard', title: t('inputUnknown') }),
            inputHint === undefined ? null : h('p', { className: 'dshd-hint' },
              h(Icon, { name: 'info', size: 12 }),
              h('span', null, inputHint)))
        }
        return h('section', { className: 'dshd-card', 'aria-labelledby': 'dshd-input-title' },
          h(CardHead, { icon: 'keyboard', title: t('input'), id: 'dshd-input-title' }),
          body)
      }

      const renderScreenCard = () => {
        let body
        if (loading) {
          body = h(Skeleton, { widths: ['46%', '34%'] })
        } else if (screenView === undefined) {
          body = h(EmptyBlock, { icon: 'monitor', title: t('noScreen') })
        } else {
          const dims = screenView.width !== undefined && screenView.height !== undefined
            ? `${Math.round(screenView.width)} × ${Math.round(screenView.height)}`
            : undefined
          body = h('div', { className: 'dshd-screen' },
            h('div', { className: 'dshd-screen-row' },
              screenView.name === undefined ? null : h('span', { className: 'dshd-screen-name' }, screenView.name),
              dims === undefined ? null : h('span', { className: 'dshd-screen-dim dshd-mono' }, dims)),
            screenView.count > 1 ? h('span', { className: 'dshd-screen-extra' }, t('monitorsCount', { n: screenView.count })) : null)
        }
        return h('section', { className: 'dshd-card', 'aria-labelledby': 'dshd-screen-title' },
          h(CardHead, { icon: 'monitor', title: t('screen'), id: 'dshd-screen-title' }),
          body)
      }

      const renderHistoryCard = () => {
        let body
        if (loading) {
          body = h(Skeleton, { widths: ['66%', '52%', '74%', '40%'] })
        } else if (history.length === 0) {
          body = h(EmptyBlock, { icon: 'clock', title: t('noHistory'), hint: t('noHistoryHint') })
        } else {
          const rows = history.map((item, index) => {
            const tone = item.ok === true ? 'ok' : item.ok === false ? 'bad' : 'muted'
            const icon = item.ok === false ? 'x' : item.ok === true ? 'check' : 'clock'
            return h('li', { key: `${item.ts ?? 'x'}-${item.action}-${index}`, className: 'dshd-hist' },
              h('span', { className: 'dshd-hist-icon', 'data-tone': tone, 'aria-hidden': 'true' },
                h(Icon, { name: icon, size: 14 })),
              h('div', { className: 'dshd-hist-body' },
                h('div', { className: 'dshd-hist-top' },
                  h('span', { className: 'dshd-code', title: item.action === '' ? undefined : item.action },
                    actionLabel(item.action)),
                  h(RelativeTime, { ts: item.ts, now, t })),
                item.detail === '' ? null : h('p', { className: 'dshd-hist-detail', title: item.detail }, detailLabel(item.detail))))
          })
          body = h('div', { className: 'dshd-history-wrap' },
            h('ul', { className: 'dshd-history', 'aria-label': t('history') }, rows),
            history.length > 5
              ? h('div', {
                  className: 'dshd-history-fade',
                  'data-fade': history.length > HISTORY_SCROLL_ROWS ? 'always' : 'narrow',
                  'aria-hidden': 'true',
                })
              : null)
        }
        return h('section', { className: 'dshd-card dshd-history-card', 'aria-labelledby': 'dshd-history-title' },
          h(CardHead, { icon: 'clock', title: t('history'), id: 'dshd-history-title' },
            loading ? null : h('span', { className: 'dshd-count' }, String(history.length))),
          body)
      }

      const renderPermissionsCard = () => {
        const consentText = consentNote === 'autonomous'
          ? t('consentAutonomous')
          : consentNote === 'approvalAll'
            ? t('consentApprovalAll')
            : consentNote === 'approvalNone'
              ? t('consentApprovalNone')
              : undefined
        const confirmBlock = confirmReset
          ? h('div', { className: 'dshd-confirm', role: 'group', 'aria-label': t('clearConfirmGroup') },
              h('p', { className: 'dshd-confirm-text' },
                t('clearConfirm'),
                h('span', null, t('clearConfirmSub'))),
              h('div', { className: 'dshd-confirm-actions' },
                h('button', {
                  type: 'button',
                  ref: confirmCancelRef,
                  className: 'dshd-btn dshd-btn-ghost dshd-btn-sm',
                  onClick: onCancelReset,
                }, t('cancel')),
                h('button', {
                  type: 'button',
                  className: 'dshd-btn dshd-btn-danger dshd-btn-sm',
                  onClick: onDeleteAll,
                  disabled: permBusy !== undefined,
                  'aria-busy': permBusy === 'reset' ? 'true' : undefined,
                }, permBusy === 'reset' ? t('clearing') : t('clearYes'))))
          : null

        let listBody
        if (loading) {
          listBody = h(Skeleton, { widths: ['76%', '58%', '68%'] })
        } else if (permissions.length === 0) {
          listBody = h(EmptyBlock, {
            icon: 'shield',
            title: t('permsEmpty'),
            hint: t('permsEmptyHint'),
            className: 'dshd-empty-perms',
          })
        } else {
          listBody = h('ul', { className: 'dshd-perms', 'aria-label': t('permissions') },
            permissions.map(group => {
              const denyOnly = group.denyOnly === true
              const label = denyOnly ? t('reask') : t('forget')
              const hint = denyOnly ? t('reaskHint') : t('forgetHint')
              const aria = denyOnly
                ? t('reaskAria', { app: group.name })
                : t('forgetAria', { app: group.name })
              const busy = permBusy === group.key
              const decisionChips = group.decisions.map(decision => h(StateChip, {
                key: `decision-${decision}`,
                tone: decision === 'allow' ? 'ok' : 'bad',
                label: decision === 'allow' ? t('allow') : t('deny'),
              }))
              const scopeChips = group.scopes.map(scope => h('span', { key: `scope-${scope}`, className: 'dshd-chip' },
                scope === 'persistent' ? t('scopePersistent') : t('scopeSession')))
              const subtitle = group.exe !== undefined
                ? h('span', { className: 'dshd-perm-exe', title: t('exeTitle', { path: group.exe }) }, group.exe)
                : group.key !== group.name
                  ? h('span', { className: 'dshd-perm-exe' }, group.key)
                  : null
              return h('li', { key: group.key, className: 'dshd-perm' },
                h('div', { className: 'dshd-perm-main' },
                  h('span', { className: 'dshd-perm-name' }, group.name),
                  subtitle,
                  decisionChips.length + scopeChips.length === 0
                    ? null
                    : h('span', { className: 'dshd-perm-chips' }, [...decisionChips, ...scopeChips])),
                h('button', {
                  type: 'button',
                  className: 'dshd-btn dshd-btn-ghost dshd-btn-sm dshd-perm-action',
                  onClick: () => onRevoke(group.key),
                  disabled: permBusy !== undefined,
                  'aria-label': aria,
                  title: hint,
                  'aria-busy': busy ? 'true' : undefined,
                },
                  h(Icon, { name: denyOnly ? 'reask' : 'trash', size: 12 }),
                  h('span', null, label)))
            }))
        }

        return h('section', { className: 'dshd-card dshd-perms-card', 'aria-labelledby': 'dshd-perms-title' },
          h('div', { className: 'dshd-card-head' },
            h(Icon, { name: 'shield', size: 14, className: 'dshd-card-icon' }),
            h('h2', { className: 'dshd-card-title', id: 'dshd-perms-title' }, t('permissions')),
            h('button', {
              type: 'button',
              ref: clearAllRef,
              className: 'dshd-btn dshd-btn-danger dshd-btn-sm dshd-head-action',
              onClick: onClearAllClick,
              disabled: loading || permBusy !== undefined || permissions.length === 0,
              'aria-label': t('clearAllAria'),
              title: t('clearAllAria'),
              'aria-busy': permBusy === 'reset' ? 'true' : undefined,
            },
              h(Icon, { name: 'trash', size: 13 }),
              h('span', null, permBusy === 'reset' ? t('clearing') : t('clearAll')))),
          h('p', { className: 'dshd-desc' }, t('permsDesc')),
          consentText === undefined ? null : h('div', { className: 'dshd-note' },
            h(Icon, { name: 'info', size: 13 }),
            h('span', null, consentText)),
          confirmBlock,
          permError === undefined ? null : h('div', { className: 'dshd-inline-error', role: 'alert' },
            h(Icon, { name: 'alert', size: 13 }),
            h('span', null, permissionErrorText(permError, t))),
          listBody)
      }

      const renderFooter = () => h('footer', { className: 'dshd-foot' },
        h('p', { className: 'dshd-foot-note' },
          h(Icon, { name: 'info', size: 13 }),
          h('span', null, t('footerNote'))),
        h('span', { className: 'dshd-version' }, version === undefined ? PLUGIN_NAME : `${PLUGIN_NAME} v${version}`))

      const renderErrorCard = (view, onAction, busy) => h('div', { className: 'dshd-error-wrap' },
        h('div', { className: 'dshd-error-card', role: 'alert' },
          h('span', { className: 'dshd-error-icon', 'aria-hidden': 'true' }, h(Icon, { name: 'alert', size: 22 })),
          h('h2', { className: 'dshd-error-title' }, view.title),
          h('p', { className: 'dshd-error-body' }, view.body),
          view.hint === undefined ? null : h('p', { className: 'dshd-error-hint' }, view.hint),
          h('div', { className: 'dshd-error-actions' },
            h('button', {
              type: 'button',
              className: 'dshd-btn dshd-btn-primary',
              onClick: onAction,
              disabled: busy === true,
              'aria-busy': busy === true ? 'true' : undefined,
            },
              h(Icon, { name: 'refresh', size: 13, className: busy === true ? 'dshd-spin' : undefined }),
              h('span', null, view.action === 'reload' ? t('reloadPage') : t('retry'))))))

      const renderNoToken = () => renderErrorCard(
        { title: t('errorTitleAuth'), body: t('errNoToken'), hint: t('reloadHint'), action: 'reload' },
        reloadPage,
        false,
      )

      const renderInitialError = () => {
        const view = errorViewOf(stateError, t)
        const onAction = view.action === 'reload' ? reloadPage : onRefresh
        return renderErrorCard(view, onAction, view.action === 'retry' ? refreshing : false)
      }

      const renderDashboard = () => h('div', { className: 'dshd-layout' },
        renderPreview(),
        h('div', { className: 'dshd-cards' },
          renderActiveCard(),
          renderLastCard(),
          renderInputCard(),
          renderScreenCard()),
        renderHistoryCard(),
        renderPermissionsCard())

      /* Return --------------------------------------------------------- */

      const body = token === ''
        ? renderNoToken()
        : snapshot === undefined
          ? (stateErrorKind !== undefined ? renderInitialError() : renderDashboard())
          : renderDashboard()

      return h('div', {
        className: 'dshd-root',
        'data-status': status,
        'data-paused': paused ? 'true' : 'false',
      },
        h('div', { className: 'dshd-shell' },
          renderHead(),
          h('div', { className: 'dshd-sr', role: 'status', 'aria-live': 'polite' }, liveText),
          renderBanners(),
          body,
          renderFooter()))
    }

    /* ------------------------------------------------------------------ *
     * Inyección de estilos y registro en el Host.                         *
     * ------------------------------------------------------------------ */

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return () => {}
      let element = document.getElementById(STYLE_ID)
      if (element === null) {
        element = document.createElement('style')
        element.id = STYLE_ID
        element.setAttribute('data-dsh-desktop', 'panel')
        document.head.appendChild(element)
      }
      element.textContent = STYLES
      return () => {
        if (element !== null && element.parentNode !== null) element.parentNode.removeChild(element)
      }
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, es }), 'dsh-desktop-hyprland: diccionarios del panel')
        ctx.effect(() => ensureStyles(), 'dsh-desktop-hyprland: estilos del panel')
        const t = ctx.locale.bind(NS)

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: 'desktop',
          order: 20,
          locale: NS,
          label: () => t('nav'),
        }, DesktopGlyph))

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: 'desktop',
          locale: NS,
        }, DesktopPanel))
      },
    }
  },
})
