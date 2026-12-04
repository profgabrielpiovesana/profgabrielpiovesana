const youtubeIdPattern = /^[A-Za-z0-9_-]{11}$/u;

export function getYouTubeId(input) {
  const text = input.trim();
  if (youtubeIdPattern.test(text)) return text;
  try {
    const url = new URL(text);
    if (url.protocol !== 'https:') return null;
    let id = null;
    if (url.hostname === 'youtu.be') id = url.pathname.slice(1);
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
      id = url.pathname === '/watch' ? url.searchParams.get('v') :
        url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/u)?.[1];
    }
    return youtubeIdPattern.test(id || '') ? id : null;
  } catch {
    return null;
  }
}

export function createPlaybackTracker() {
  let previous;
  let run;
  const pending = [];
  return {
    sample({ time, clock, playing, rate }) {
      if (previous?.playing && Number.isFinite(time) && time >= 0) {
        const elapsed = (clock - previous.clock) / 1000;
        const delta = time - previous.time;
        if (elapsed > 0 && elapsed <= 2 && delta > 0 && delta <= elapsed * previous.rate + 0.2) {
          if (!run || run.end !== previous.time) {
            run = { start: previous.time, end: time };
            pending.push(run);
          } else {
            run.end = time;
          }
        } else if (delta !== 0 || !playing) {
          run = undefined;
        }
      } else {
        run = undefined;
      }
      previous = { time, clock, playing, rate };
    },
    take(duration) {
      const ranges = pending.splice(0, 100).flatMap(({ start, end }) => {
        const i = Math.max(0, Math.round(start * 10));
        const f = Math.min(duration, Math.round(end * 10));
        return f > i ? [{ i, f }] : [];
      });
      run = undefined;
      return ranges;
    },
  };
}

let playerReady;
function loadPlayer() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  playerReady ||= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = setTimeout(() => fail(), 12000);
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      playerReady = undefined;
      reject(new Error('Não foi possível carregar o player do YouTube.'));
    };
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timeout);
      resolve(window.YT);
    };
    script.src = 'https://www.youtube.com/iframe_api';
    script.onerror = fail;
    document.head.append(script);
  });
  return playerReady;
}

export function playLesson({ container, lesson, save, onProgress, onError, onPlay }) {
  const tracker = createPlaybackTracker();
  const placeholder = document.createElement('div');
  container.replaceChildren(placeholder);
  let disposed = false;
  let player;
  let interval;
  let ticks = 0;
  let duration = 0;
  let unsaved = [];
  let saving = false;
  let completed = lesson.concluido;
  const sample = () => {
    if (!player?.getDuration) return;
    const measured = Math.round(player.getDuration() * 10);
    if (Number.isFinite(measured) && measured > 0) duration = measured;
    tracker.sample({
      time: player.getCurrentTime(), clock: performance.now(),
      playing: player.getPlayerState() === 1, rate: player.getPlaybackRate() || 1,
    });
  };
  const flush = async () => {
    if (!duration || completed) return;
    unsaved.push(...tracker.take(duration));
    if (saving || !unsaved.length) return;
    saving = true;
    const batch = unsaved.splice(0, 100);
    let saved = false;
    try {
      completed = await save(lesson.id, duration, batch);
      saved = true;
      onProgress(completed);
    } catch {
      unsaved.unshift(...batch);
      if (!disposed) onError('O progresso ainda não foi salvo. Aguarde uma nova tentativa.');
    } finally {
      saving = false;
      if (disposed && saved && unsaved.length) void flush();
    }
  };
  loadPlayer().then(YT => {
    if (disposed) return;
    player = new YT.Player(placeholder, {
      videoId: lesson.youtube_id,
      playerVars: { origin: window.location.origin, playsinline: 1 },
      events: {
        onReady: event => {
          if (disposed) return;
          event.target.getIframe().title = lesson.titulo;
          interval = setInterval(() => {
            sample();
            if (++ticks % 10 === 0) void flush();
          }, 500);
        },
        onStateChange: event => {
          if (disposed) return;
          if (event.data === 1) onPlay?.(lesson.id);
          sample();
          if ([0, 2].includes(event.data)) void flush();
        },
        onError: () => { if (!disposed) onError('Este vídeo está indisponível ou não permite reprodução no portal.'); },
      },
    });
  }).catch(error => { if (!disposed) onError(error.message); });
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') { sample(); void flush(); }
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    if (disposed) return;
    sample();
    disposed = true;
    clearInterval(interval);
    document.removeEventListener('visibilitychange', onVisibility);
    void flush();
    player?.destroy();
    container.replaceChildren();
  };
}
