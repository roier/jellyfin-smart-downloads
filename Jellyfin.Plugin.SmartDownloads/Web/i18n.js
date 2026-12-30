// Localization (English + Spanish) for Jellyfin Smart Downloads

const STRINGS = {
  en: {
    downloadsTitle: 'Offline Downloads',
    downloadsTooltip: 'Offline downloads',
    downloadsReadyTooltip: 'Offline downloads, {count} ready',
    downloadingTooltip: 'Downloading {label} {pct}%',
    close: 'Close',
    localStorage: 'Local storage',
    quotaOf: '{used} of {total}',
    limit: 'Limit',
    engineOpfsPersistent: 'OPFS persistent storage',
    engineOpfsActive: 'OPFS local storage',
    engineIdbHttp: 'HTTP mode via IndexedDB',
    engineNone: 'Local storage unavailable',
    httpBanner: 'Using IndexedDB on plain HTTP. Open Jellyfin over HTTPS for OPFS and notifications.',
    blockedBanner: '{browser} is blocking local storage in this tab.',
    checkRulesNow: 'Check rules now',
    enableAlerts: 'Enable notifications',
    alertsEnabled: 'Notifications enabled',
    alertsDenied: 'Notification permission denied',
    alertsRequireHttps: 'Notifications require opening Jellyfin over HTTPS',
    emptyActive: 'No active downloads right now.',
    emptyReady: 'Open any movie or series and tap download to save it for offline playback.',
    emptyRules: 'Enable Smart Downloads on any TV series to automatically keep upcoming episodes ready.',
    activeTitleEmpty: 'In progress and queue',
    activeTitle: 'In progress and queue',
    readyTitleEmpty: 'Ready offline',
    readyTitleOne: 'Ready offline',
    readyTitleMany: 'Ready offline',
    rulesTitleEmpty: 'Series with Smart Downloads',
    rulesSeriesOne: 'Series with Smart Downloads',
    rulesSeriesMany: 'Series with Smart Downloads',
    rulesMovieOne: 'Movie with Smart Downloads',
    rulesMovieMany: 'Movies with Smart Downloads',
    rulesMixed: 'Series/Movies with Smart Downloads',
    pause: 'Pause',
    resume: 'Resume',
    cancel: 'Cancel',
    play: 'Play',
    delete: 'Delete',
    ready: 'Ready',
    connecting: 'Connecting...',
    paused: 'Paused',
    error: 'Error',
    queued: 'Queued',
    stereoAudioProg: 'Stereo audio {size}',
    subtitlesOne: '1 subtitle',
    subtitlesMany: '{count} subtitles',
    keepAhead: 'Keep ahead',
    deleteAfterWatched: 'Delete after watched',
    keepWatched: 'Keep watched',
    autoDownloadNew: 'Download new releases',
    noAutoNew: 'Manual new releases',
    checkNow: 'Check now',
    disable: 'Disable',
    disableSmartTip: 'Disable Smart Downloads',
    downloadOffline: 'Download offline',
    playOffline: 'Play offline',
    downloadingPauseTip: 'Downloading {pct}%, pause',
    pausedResumeTip: 'Paused {pct}%, resume',
    queuedTip: 'Queued, open downloads',
    smartOnTip: 'Smart Downloads active',
    smartOffTip: 'Enable Smart Downloads',
    addedToDownloads: 'Added to downloads: {name}',
    removedFromDevice: 'Removed from device: {label}',
    smartEnabledFor: 'Smart Downloads enabled for {name}',
    smartDisabled: 'Smart Downloads disabled for this series',
    smartUpToDate: 'Smart Downloads checked. Everything is up to date.',
    smartUpdated: 'Smart Downloads updated: {summary}',
    watchedCleanedOne: '1 watched removed',
    watchedCleanedMany: '{count} watched removed',
    episodesQueuedOne: '1 episode queued',
    episodesQueuedMany: '{count} episodes queued',
    newEpNotifTitle: 'New episode detected',
    newEpNotifBody: 'Added to your Smart Downloads queue.',
    readyOfflineToast: 'Ready offline: {label}',
    readyOfflineNotifTitle: 'Download ready in Jellyfin',
    readyOfflineNotifBody: '{label} is ready for offline playback.',
    pausedOfflineToast: 'Download paused while offline: {label}',
    downloadErrorToast: 'Error downloading {label}: {error}',
    quotaReachedToast: 'Local storage limit ({limit}) reached. Free space in Downloads.',
    quotaReachedErr: '{limit} storage limit reached',
    noDownloadableFile: 'This item does not have a downloadable media file.',
    storageBlockedToast: 'This browser is blocking local storage in this tab.',
    connectionRestored: 'Connection restored. Syncing downloads...',
    offlineNotice: 'Offline. Your saved local files remain available in Downloads.',
    watchedFreed: 'Watched episode removed from local storage: {label}',
    notCompleteYet: 'This download is not finished yet.',
    cannotOpenLocal: 'Could not open local file. Try downloading it again.',
    back: 'Back',
    markWatchedExit: 'Mark watched & exit',
    noSubtitles: 'No subtitles',
    openInJellyfin: 'Open in Jellyfin',
    codecUnsupported: 'This file uses a codec Chrome cannot decode locally.',
    generatingAudio: 'Generating stereo audio ({size})...',
    audioSyncedToast: 'Stereo audio synced and saved offline',
    audioFailedBanner: 'Could not download compatible audio: {error}',
    audioOfflineBanner: 'Dolby/DTS audio is not supported natively in this browser. Connect online once to cache a stereo Opus track.',
    audioFetchingBanner: '{codec} audio is not supported natively in this browser. Caching stereo Opus track offline...',
    playOrPause: 'Play or pause',
    rewind10: 'Rewind 10 seconds',
    forward10: 'Forward 10 seconds',
    mute: 'Mute',
    volume: 'Volume',
    subtitlesLabel: 'Subtitles',
    playbackSpeed: 'Playback speed',
    fullscreen: 'Fullscreen',
    playbackProgress: 'Playback progress',
    etaSeconds: '~{s}s left',
    etaMinutes: '~{m}m {s}s',
    etaHours: '~{h}h {m}m',
    epReadyBadge: 'Ready offline',
    epDownloadingBadge: 'Downloading {pct}%',
    epPausedBadge: 'Paused {pct}%',
    epQueuedBadge: 'Queued'
  },
  es: {
    downloadsTitle: 'Descargas offline',
    downloadsTooltip: 'Descargas offline',
    downloadsReadyTooltip: 'Descargas offline, {count} listos',
    downloadingTooltip: 'Descargando {label} {pct}%',
    close: 'Cerrar',
    localStorage: 'Espacio local',
    quotaOf: '{used} de {total}',
    limit: 'Límite',
    engineOpfsPersistent: 'Motor OPFS persistente',
    engineOpfsActive: 'Motor OPFS activo',
    engineIdbHttp: 'Modo HTTP local en IndexedDB',
    engineNone: 'Almacenamiento local no disponible',
    httpBanner: 'En HTTP local se usa IndexedDB. Abre Jellyfin por HTTPS para OPFS y avisos.',
    blockedBanner: '{browser} bloquea el almacenamiento local en esta pestaña.',
    checkRulesNow: 'Revisar reglas ahora',
    enableAlerts: 'Activar avisos',
    alertsEnabled: 'Notificaciones activadas',
    alertsDenied: 'Permiso de notificaciones denegado',
    alertsRequireHttps: 'Las notificaciones requieren abrir Jellyfin en HTTPS',
    emptyActive: 'No hay descargas activas en este momento.',
    emptyReady: 'Abre una película o serie en Jellyfin y pulsa descargar para guardarla aquí.',
    emptyRules: 'Activa Smart Downloads desde cualquier serie para bajar capítulos automáticamente.',
    activeTitleEmpty: 'En progreso y cola',
    activeTitle: 'En progreso y cola',
    readyTitleEmpty: 'Listos sin conexión',
    readyTitleOne: 'Listo sin conexión',
    readyTitleMany: 'Listos sin conexión',
    rulesTitleEmpty: 'Series con Smart Downloads',
    rulesSeriesOne: 'Serie con Smart Downloads',
    rulesSeriesMany: 'Series con Smart Downloads',
    rulesMovieOne: 'Película con Smart Downloads',
    rulesMovieMany: 'Películas con Smart Downloads',
    rulesMixed: 'Series/Películas con Smart Downloads',
    pause: 'Pausar',
    resume: 'Reanudar',
    cancel: 'Cancelar',
    play: 'Reproducir',
    delete: 'Borrar',
    ready: 'Listo',
    connecting: 'Conectando...',
    paused: 'En pausa',
    error: 'Error',
    queued: 'En cola',
    stereoAudioProg: 'Audio estéreo {size}',
    subtitlesOne: '1 subtítulo',
    subtitlesMany: '{count} subtítulos',
    keepAhead: 'Mantener por delante',
    deleteAfterWatched: 'Borrar al terminar',
    keepWatched: 'Conservar vistos',
    autoDownloadNew: 'Bajar estrenos al salir',
    noAutoNew: 'Sin estrenos automáticos',
    checkNow: 'Revisar ahora',
    disable: 'Desactivar',
    disableSmartTip: 'Desactivar Smart Downloads',
    downloadOffline: 'Descargar offline',
    playOffline: 'Reproducir offline',
    downloadingPauseTip: 'Descargando {pct}%, pausar',
    pausedResumeTip: 'Pausado {pct}%, reanudar',
    queuedTip: 'En cola, ver descargas',
    smartOnTip: 'Smart Downloads activo',
    smartOffTip: 'Activar Smart Downloads',
    addedToDownloads: 'Agregado a descargas: {name}',
    removedFromDevice: 'Eliminado del equipo: {label}',
    smartEnabledFor: 'Smart Downloads activado para {name}',
    smartDisabled: 'Smart Downloads desactivado para esta serie',
    smartUpToDate: 'Smart Downloads revisado. Todo está al día.',
    smartUpdated: 'Smart Downloads actualizado: {summary}',
    watchedCleanedOne: '1 visto liberado',
    watchedCleanedMany: '{count} vistos liberados',
    episodesQueuedOne: '1 episodio en cola',
    episodesQueuedMany: '{count} episodios en cola',
    newEpNotifTitle: 'Nuevo episodio detectado',
    newEpNotifBody: 'Se agregó a la cola de descargas automáticas.',
    readyOfflineToast: 'Listo sin conexión: {label}',
    readyOfflineNotifTitle: 'Descarga lista en Jellyfin',
    readyOfflineNotifBody: '{label} ya se puede reproducir sin conexión.',
    pausedOfflineToast: 'Descarga pausada por falta de conexión: {label}',
    downloadErrorToast: 'Error descargando {label}: {error}',
    quotaReachedToast: 'Límite local de {limit} alcanzado. Libera espacio en Descargas.',
    quotaReachedErr: 'Límite de {limit} alcanzado',
    noDownloadableFile: 'Este título no tiene un archivo descargable disponible.',
    storageBlockedToast: 'Este navegador bloquea el almacenamiento local en esta pestaña.',
    connectionRestored: 'Conexión restaurada. Sincronizando descargas...',
    offlineNotice: 'Sin conexión. Tus archivos locales siguen disponibles en Descargas.',
    watchedFreed: 'Episodio visto liberado del disco: {label}',
    notCompleteYet: 'La descarga todavía no está completa.',
    cannotOpenLocal: 'No se pudo abrir el archivo local. Intenta descargarlo de nuevo.',
    back: 'Volver',
    markWatchedExit: 'Marcar visto y salir',
    noSubtitles: 'Sin subtítulos',
    openInJellyfin: 'Abrir en Jellyfin',
    codecUnsupported: 'Este archivo usa un códec que el navegador no decodifica localmente.',
    generatingAudio: 'Generando audio estéreo compatible ({size})...',
    audioSyncedToast: 'Audio estéreo sincronizado y guardado offline',
    audioFailedBanner: 'No se pudo descargar el audio compatible: {error}',
    audioOfflineBanner: 'Este archivo tiene audio Dolby/DTS incompatible con el navegador. Conéctate una vez para guardar la pista estéreo.',
    audioFetchingBanner: 'Audio {codec} incompatible con el navegador. Descargando pista estéreo offline...',
    playOrPause: 'Reproducir o pausar',
    rewind10: 'Retroceder 10 segundos',
    forward10: 'Adelantar 10 segundos',
    mute: 'Silenciar',
    volume: 'Volumen',
    subtitlesLabel: 'Subtítulos',
    playbackSpeed: 'Velocidad de reproducción',
    fullscreen: 'Pantalla completa',
    playbackProgress: 'Progreso de reproducción',
    etaSeconds: '~{s}s restantes',
    etaMinutes: '~{m}m {s}s',
    etaHours: '~{h}h {m}m',
    epReadyBadge: 'Listo offline',
    epDownloadingBadge: 'Descargando {pct}%',
    epPausedBadge: 'Pausado {pct}%',
    epQueuedBadge: 'En cola'
  }
};

let activeLang = 'en';

export function detectLanguage(override = 'auto') {
  if (override === 'en' || override === 'es') {
    activeLang = override;
    return activeLang;
  }
  const candidates = [];
  try {
    if (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) {
      candidates.push(document.documentElement.lang);
    }
    if (typeof navigator !== 'undefined' && navigator.language) {
      candidates.push(navigator.language);
    }
  } catch (_) {}
  const joined = candidates.join(' ').toLowerCase();
  activeLang = joined.includes('es') ? 'es' : 'en';
  return activeLang;
}

export function getLang() {
  return activeLang;
}

export function t(key, vars = {}) {
  const dict = STRINGS[activeLang] || STRINGS.en;
  let str = dict[key] !== undefined ? dict[key] : (STRINGS.en[key] || key);
  for (const [k, v] of Object.entries(vars)) {
    str = str.replaceAll(`{${k}}`, String(v));
  }
  return str;
}

export function formatEtaLocalized(remainingBytes, bps) {
  const rem = Number(remainingBytes) || 0;
  const speed = Number(bps) || 0;
  if (rem <= 0 || speed <= 0) return '';
  const sec = Math.max(1, Math.ceil(rem / speed));
  if (sec < 60) return t('etaSeconds', { s: sec });
  const mins = Math.floor(sec / 60);
  const remS = sec % 60;
  if (mins < 60) return t('etaMinutes', { m: mins, s: String(remS).padStart(2, '0') });
  const hrs = Math.floor(mins / 60);
  const remM = mins % 60;
  return t('etaHours', { h: hrs, m: String(remM).padStart(2, '0') });
}
