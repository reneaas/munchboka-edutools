/* Presentation playback: reveal after four uninterrupted seconds of PLAYING.
 * This is a timing workaround, not a guarantee about YouTube's title UI. */
(() => {
  'use strict';
  // Shared by the editor, previews and the live player.
  window.quizVideoStart = value => {
    const text = String(value ?? '').trim();
    let seconds;
    if (/^\d*$/.test(text)) seconds = Number(text);
    else if (/^\d+:[0-5]\d$/.test(text)) { const [m,s] = text.split(':').map(Number); seconds = m*60+s; }
    else if (/^(?:\d+h)?(?:\d+m)?(?:\d+s)?$/.test(text) && text) {
      const parts = text.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
      seconds = Number(parts[1]||0)*3600+Number(parts[2]||0)*60+Number(parts[3]||0);
    }
    if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 2147483647) throw new Error('Skriv starttid som 1:30 eller 90 sekunder.');
    return seconds;
  };
  window.quizVideoLinkStart = value => {
    try {
      const url = new URL(value);
      if (!['youtu.be','youtube.com','www.youtube.com','m.youtube.com'].includes(url.hostname)) return null;
      const time = url.searchParams.get('t') ?? url.searchParams.get('start') ?? new URLSearchParams(url.hash.slice(1)).get('t');
      return time === null ? null : window.quizVideoStart(time);
    } catch (_) { return null; }
  };
  const audioKey = 'livequiz-video-audio', audioViews = new Set();
  let videoVolume = 50, videoMuted = false;
  try {
    const saved = JSON.parse(localStorage.getItem(audioKey));
    if (Number.isInteger(saved?.volume) && saved.volume >= 0 && saved.volume <= 100) videoVolume = saved.volume;
    if (typeof saved?.muted === 'boolean') videoMuted = saved.muted;
  } catch (_) {}
  function saveAudio() {
    try { localStorage.setItem(audioKey, JSON.stringify({volume:videoVolume, muted:videoMuted})); } catch (_) {}
    audioViews.forEach(update => update());
  }
  let apiReady;
  function loadAPI() {
    if (window.YT?.Player) return Promise.resolve(window.YT);
    if (apiReady) return apiReady;
    apiReady = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const timeout = setTimeout(() => reject(new Error('YouTube svarte ikke. Last siden på nytt for å prøve igjen.')), 15000);
      window.onYouTubeIframeAPIReady = () => { clearTimeout(timeout); resolve(window.YT); };
      script.onerror = () => { clearTimeout(timeout); reject(new Error('YouTube kunne ikke lastes. Kontroller nettforbindelsen.')); };
      script.src = 'https://www.youtube.com/iframe_api'; document.head.append(script);
    });
    return apiReady;
  }
  window.quizYouTube = async (target, videoId, autoplay = true, start = 0) => {
    const startSeconds = window.quizVideoStart(start);
    const wrap = document.createElement('div'), screen = document.createElement('div'), frame = document.createElement('iframe');
    wrap.className = 'quiz-video'; screen.className = 'quiz-video-screen';
    frame.title = 'YouTube-video'; frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true');
    frame.allow = 'autoplay; encrypted-media'; frame.referrerPolicy = 'strict-origin-when-cross-origin';
    // API initiates playback only after its listeners are ready.
    frame.src = 'https://www.youtube-nocookie.com/embed/' + videoId + '?' + new URLSearchParams({start:String(startSeconds), enablejsapi:'1', origin:location.origin, autoplay:'0', mute:'1', controls:'0', disablekb:'1', playsinline:'1', cc_load_policy:'0', rel:'0'});
    const control = document.createElement('button'), message = document.createElement('p');
    control.type = 'button'; control.className = 'secondary'; control.textContent = 'Spill av'; control.disabled = true;
    message.className = 'hint'; message.setAttribute('role', 'status'); message.textContent = 'Laster YouTube …';
    const controls = document.createElement('div'), volumeLabel = document.createElement('label'), slider = document.createElement('input'), level = document.createElement('span'), mute = document.createElement('button');
    controls.className = 'quiz-video-controls';volumeLabel.className = 'quiz-video-volume';
    slider.type = 'range';slider.min = '0';slider.max = '100';slider.step = '1';slider.disabled = true;slider.setAttribute('aria-label','Videovolum');
    mute.type = 'button';mute.className = 'quiet';mute.disabled = true;
    volumeLabel.append(document.createTextNode('Videovolum'),slider,level);controls.append(control,volumeLabel,mute);
    screen.append(frame); wrap.append(screen, controls, message); target.append(wrap);
    let player, timer, state = -1, disposed = false, observer, ready = false;
    function applyAudio(target = player) {
      target.setVolume(videoVolume);
      if (videoMuted || videoVolume === 0) target.mute(); else target.unMute();
    }
    function updateAudio() {
      slider.value = String(videoVolume);level.textContent = videoVolume + '%';
      slider.setAttribute('aria-valuetext',videoVolume + ' prosent');
      mute.textContent = videoMuted ? 'Slå på videolyd' : 'Demp video';
      mute.setAttribute('aria-pressed',String(videoMuted));
      if (ready && !disposed) applyAudio();
    }
    slider.onkeydown = event => { if (['ArrowLeft','ArrowRight'].includes(event.key)) event.stopPropagation(); };
    slider.oninput = () => { videoVolume = Number(slider.value);videoMuted = false;saveAudio(); };
    mute.onclick = () => { videoMuted = !videoMuted;saveAudio(); };
    audioViews.add(updateAudio);updateAudio();
    const hide = () => { clearTimeout(timer); timer = undefined; screen.classList.remove('video-visible'); };
    const dispose = () => { disposed = true; hide(); audioViews.delete(updateAudio); observer?.disconnect(); player?.destroy(); };
    const fail = text => { hide(); ready = false; control.disabled = slider.disabled = mute.disabled = true; message.textContent = text; };
    function changed(value) {
      if (disposed) return;
      const previous = state; state = value;
      control.textContent = value === 1 ? 'Pause' : value === 0 ? 'Spill igjen' : 'Spill av';
      if (value === 1) {
        if (previous === 1) return;
        message.textContent = 'Videoen spilles og vises etter fire sekunder.';
        timer = setTimeout(() => {
          if (!wrap.isConnected || disposed || state !== 1) return;
          screen.classList.add('video-visible'); message.textContent = 'Spiller av.';
        }, 4000);
      } else {
        hide();
        message.textContent = value === 0 ? 'Avspillingen er ferdig.' : value === 3 ? 'Laster video …' : 'Trykk Spill av for lyd. Videoen vises etter fire sekunder.';
      }
    }
    try {
      const YT = await loadAPI();
      if (!wrap.isConnected) { dispose(); return; }
      observer = new MutationObserver(() => { if (!wrap.isConnected) dispose(); });
      observer.observe(document.body, {childList:true, subtree:true});
      player = new YT.Player(frame, {events: {
        onReady: event => {
          if (disposed) return;
          ready = true; control.disabled = slider.disabled = mute.disabled = false; message.textContent = 'Trykk Spill av for lyd. Videoen vises etter fire sekunder.';
          applyAudio(event.target);
          if (autoplay) event.target.playVideo();
        },
        onStateChange: event => changed(event.data),
        onAutoplayBlocked: () => { if (!disposed) { hide(); message.textContent = 'Nettleseren blokkerte automatisk avspilling. Trykk Spill av.'; } },
        onError: () => { if (!disposed) fail('Videoen kunne ikke spilles av. Den kan være utilgjengelig eller blokkert for innbygging.'); }
      }});
      control.onclick = () => {
        if (state === 1) { hide(); player.pauseVideo(); }
        else { if (state === 0) player.seekTo(startSeconds, true); applyAudio(); player.playVideo(); }
      };
    } catch (err) { if (!disposed && wrap.isConnected) fail(err.message); }
  };
})();
