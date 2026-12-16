/* ==========================================================================
   FENG — Vol. 01
   Audio-reactive wind, waveform transport and playback.
   ========================================================================== */
(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const rand = (min, max) => min + Math.random() * (max - min);
  const pad2 = (value) => String(value).padStart(2, '0');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const body = document.body;
  const loader = $('#loader');
  const loaderBar = $('#loaderBar');
  const loaderNum = $('#loaderNum');
  const header = $('#siteHeader');
  const dock = $('#dock');
  const dockProgress = $('#dockProgress');
  const dockTime = $('#dockTime');
  const toast = $('#toast');

  /* ------------------------------------------------------------------------
     Timeline data — 96 RMS bars sampled from the 40-second cut.
     ------------------------------------------------------------------------ */
  const FENG_WAVE = [
    0.511, 0.534, 0.569, 0.521, 0.575, 0.844, 0.633, 0.416, 0.304, 1.0, 0.776, 0.804,
    0.855, 0.854, 0.853, 0.849, 0.811, 0.789, 0.782, 0.789, 0.812, 0.846, 0.842, 0.832,
    0.838, 0.839, 0.803, 0.789, 0.769, 0.851, 0.851, 0.849, 0.862, 0.85, 0.814, 0.764,
    0.755, 0.814, 0.84, 0.838, 0.835, 0.819, 0.82, 0.782, 0.783, 0.812, 0.85, 0.863,
    0.851, 0.861, 0.847, 0.81, 0.784, 0.786, 0.832, 0.866, 0.841, 0.846, 0.846, 0.81,
    0.814, 0.756, 0.796, 0.842, 0.845, 0.84, 0.843, 0.829, 0.789, 0.781, 0.769, 0.814,
    0.838, 0.849, 0.849, 0.817, 0.817, 0.768, 0.756, 0.812, 0.835, 0.836, 0.837, 0.854,
    0.863, 0.811, 0.808, 0.821, 0.854, 0.832, 0.829, 0.844, 0.829, 0.83, 0.814, 0.794
  ];
  const CHAPTER_STARTS = [0, 3.74, 18, 37.5];
  const FALLBACK_DURATION = 40;

  /* ------------------------------------------------------------------------
     Elements
     ------------------------------------------------------------------------ */
  const audio = $('#audio');
  const seek = $('#seek');
  const volume = $('#volume');
  const muteBtn = $('#muteBtn');
  const curTimeEl = $('#curTime');
  const endTimeEl = $('#endTime');
  const waveform = $('#waveform');
  const waveformPop = $('#waveformPop');
  const waveCanvas = waveform;
  const chapterButtons = $$('.chapter');
  const dockUp = $('#dockUp');
  const cursorGlow = $('#cursorGlow');
  const whySection = $('#why');
  const finalSection = $('#final');
  const wechatGuide = $('#wechatGuide');
  const wechatGuideUrl = $('#wechatGuideUrl');
  const wechatCopyLink = $('#wechatCopyLink');
  const wechatCopyStatus = $('#wechatCopyStatus');

  let duration = FALLBACK_DURATION;

  /* ------------------------------------------------------------------------
     Formatting / helper UI
     ------------------------------------------------------------------------ */
  const formatTime = (value, round = false) => {
    const numeric = Math.max(0, Number(value) || 0);
    const total = round ? Math.round(numeric) : Math.floor(numeric);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${pad2(minutes)}:${pad2(seconds)}`;
  };

  let toastTimer = 0;
  function showToast(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2800);
  }

  function updatePlayLabels() {
    const playing = !audio.paused && !audio.ended;
    $$('[data-play-label]').forEach((element) => {
      const text = element.getAttribute(playing ? 'data-label-pause' : 'data-label-play');
      if (text && element.textContent !== text) element.textContent = text;
    });
    $$('[data-play-sub]').forEach((element) => {
      const text = element.getAttribute(playing ? 'data-sub-pause' : 'data-sub-play');
      if (text && element.textContent !== text) element.textContent = text;
    });
    $$('[data-play]').forEach((button) => {
      button.setAttribute('aria-label', playing ? '暂停音乐' : '播放音乐');
    });
  }

  function syncDuration() {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      duration = audio.duration;
      seek.max = String(duration);
      waveform.setAttribute('aria-valuemax', String(Math.round(duration)));
      endTimeEl.textContent = formatTime(duration, true);
    } else {
      duration = FALLBACK_DURATION;
      seek.max = String(duration);
      endTimeEl.textContent = formatTime(duration, true);
    }
  }

  /* ------------------------------------------------------------------------
     Audio graph + playback
     ------------------------------------------------------------------------ */
  const userAgent = navigator.userAgent || '';
  const isWeChat = /micromessenger|wxwork/i.test(userAgent);
  const isFileProtocol = window.location.protocol === 'file:';
  const levels = { energy: 0, bass: 0, mid: 0, high: 0 };

  let audioCtx = null;
  let analyser = null;
  let freqData = null;
  let graphConnected = false;
  let playAttempt = 0;
  let playWatchdog = 0;
  let weChatGuideOpen = false;
  let lastFocusedBeforeGuide = null;

  if (isWeChat) body.classList.add('is-wechat');

  function ensureAudioGraph() {
    if (audioCtx) return;
    // file:// is blocked by CORS, and WeChat's in-app browser can silently mute
    // or refuse Web Audio media-element routing. Play natively there and let the
    // visualizer use its time-based fallback instead.
    if (isFileProtocol || isWeChat) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      audioCtx = new AudioContextClass();
      const source = audioCtx.createMediaElementSource(audio);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.82;
      analyser.minDecibels = -82;
      analyser.maxDecibels = -12;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      freqData = new Uint8Array(analyser.frequencyBinCount);
      graphConnected = true;
    } catch (error) {
      console.warn('[FENG] Web Audio graph unavailable, falling back to synthetic levels.', error);
      graphConnected = false;
      analyser = null;
      freqData = null;
    }
  }

  function clearPlayWatchdog() {
    if (playWatchdog) {
      window.clearTimeout(playWatchdog);
      playWatchdog = 0;
    }
  }

  function bridgeCanPlay() {
    return isWeChat && window.WeixinJSBridge && typeof window.WeixinJSBridge.invoke === 'function';
  }

  function showPlaybackFailure(error) {
    if (isWeChat) {
      openWeChatGuide();
      return;
    }
    if (error && error.name === 'NotAllowedError') {
      showToast('浏览器拦住了播放，再点一次 PLAY 试试。');
    } else {
      showToast('音频没有播放成功，请刷新页面或换一个浏览器再试。');
    }
  }

  function retryViaWeChatBridge(attempt) {
    if (!bridgeCanPlay()) return false;
    let called = false;
    try {
      // Official WeChat workaround: call play() from inside getNetworkType's callback.
      window.WeixinJSBridge.invoke('getNetworkType', {}, () => {
        called = true;
        if (attempt === playAttempt) attemptPlayback(true);
      });
    } catch (error) {
      return false;
    }
    window.setTimeout(() => {
      if (called || attempt !== playAttempt) return;
      if (!audio.paused || audio.ended) return;
      playAttempt += 1;
      clearPlayWatchdog();
      showPlaybackFailure(null);
    }, 1400);
    return true;
  }

  function handlePlaybackFailure(error, attempt, viaBridge) {
    if (attempt !== playAttempt) return;
    clearPlayWatchdog();
    if (audio.ended) return;
    if (error && error.name === 'AbortError') return;
    if (!viaBridge && retryViaWeChatBridge(attempt)) return;
    showPlaybackFailure(error);
  }

  function attemptPlayback(viaBridge) {
    const attempt = ++playAttempt;
    clearPlayWatchdog();
    let result;
    try {
      // Calling play() synchronously inside the click/tap is essential for iOS Safari
      // and WeChat's in-app browser. Never await AudioContext.resume() before this.
      result = audio.play();
    } catch (error) {
      result = Promise.reject(error);
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      try {
        const resumed = audioCtx.resume();
        if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {});
      } catch (error) { /* noop */ }
    }
    if (result && typeof result.then === 'function') {
      result.then(() => {
        if (attempt === playAttempt) clearPlayWatchdog();
      }).catch((error) => {
        handlePlaybackFailure(error, attempt, viaBridge);
      });
    }
    playWatchdog = window.setTimeout(() => {
      if (attempt !== playAttempt) return;
      if (!audio.paused || audio.ended) {
        clearPlayWatchdog();
        return;
      }
      handlePlaybackFailure(null, attempt, viaBridge);
    }, 1400);
  }

  function playAudio() {
    if (audio.ended || audio.currentTime >= duration - 0.04) {
      try { audio.currentTime = 0; } catch (error) { /* noop */ }
    }
    ensureAudioGraph();
    attemptPlayback(false);
  }

  function pauseAudio() {
    playAttempt += 1;
    clearPlayWatchdog();
    audio.pause();
  }

  function togglePlay() {
    if (audio.paused || audio.ended) playAudio();
    else pauseAudio();
  }

  function seekTo(time, options = {}) {
    const target = clamp(Number(time) || 0, 0, duration);
    try { audio.currentTime = target; } catch (error) { /* noop */ }
    if (options.play) playAudio();
    updateTransport(true);
  }

  /* ------------------------------------------------------------------------
     WeChat in-app browser fallback guide
     ------------------------------------------------------------------------ */
  function getShareUrl() {
    return `${window.location.origin}${window.location.pathname}`;
  }

  function openWeChatGuide() {
    if (!wechatGuide || weChatGuideOpen) return;
    weChatGuideOpen = true;
    const active = document.activeElement;
    lastFocusedBeforeGuide = active && active !== document.body && typeof active.focus === 'function' ? active : null;
    if (wechatGuideUrl) wechatGuideUrl.textContent = getShareUrl().replace(/^https?:\/\//, '');
    if (wechatCopyStatus) {
      wechatCopyStatus.textContent = '';
      wechatCopyStatus.classList.remove('is-error');
    }
    wechatGuide.hidden = false;
    body.classList.add('is-guide-open');
    window.setTimeout(() => {
      if (!weChatGuideOpen) return;
      const focusTarget = wechatCopyLink || wechatGuide.querySelector('[data-wx-close]');
      if (focusTarget) focusTarget.focus({ preventScroll: true });
    }, 40);
  }

  function closeWeChatGuide() {
    if (!wechatGuide || !weChatGuideOpen) return;
    weChatGuideOpen = false;
    wechatGuide.hidden = true;
    body.classList.remove('is-guide-open');
    if (lastFocusedBeforeGuide && typeof lastFocusedBeforeGuide.focus === 'function') {
      try { lastFocusedBeforeGuide.focus({ preventScroll: true }); } catch (error) { /* noop */ }
    }
    lastFocusedBeforeGuide = null;
  }

  function getGuideFocusables() {
    if (!wechatGuide) return [];
    return $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', wechatGuide)
      .filter((element) => !element.disabled && element.offsetParent !== null);
  }

  function trapGuideFocus(event) {
    const items = getGuideFocusables();
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !wechatGuide.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  async function copyShareUrl() {
    const url = getShareUrl();
    let copied = false;
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch (error) {
        copied = false;
      }
    }
    if (!copied) {
      try {
        const helper = document.createElement('textarea');
        helper.value = url;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.left = '-9999px';
        helper.style.top = '0';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        helper.setSelectionRange(0, url.length);
        copied = document.execCommand('copy');
        helper.remove();
      } catch (error) {
        copied = false;
      }
    }
    if (!copied && bridgeCanPlay()) {
      try {
        window.WeixinJSBridge.invoke('setClipboardData', { data: url }, () => {});
        copied = true;
      } catch (error) {
        copied = false;
      }
    }
    if (wechatCopyStatus) {
      wechatCopyStatus.textContent = copied
        ? '网址已复制，去浏览器里粘贴打开吧。'
        : '自动复制失败，请长按上方网址手动复制。';
      wechatCopyStatus.classList.toggle('is-error', !copied);
    }
    if (wechatCopyLink) {
      if (!wechatCopyLink.dataset.originalLabel) {
        wechatCopyLink.dataset.originalLabel = wechatCopyLink.textContent;
      }
      wechatCopyLink.textContent = copied ? '已复制 ✓' : '复制网址';
      window.setTimeout(() => {
        if (wechatCopyLink) wechatCopyLink.textContent = wechatCopyLink.dataset.originalLabel || '复制网址';
      }, 1800);
    }
  }

  if (wechatGuide) {
    if (wechatGuideUrl) wechatGuideUrl.textContent = getShareUrl().replace(/^https?:\/\//, '');
    wechatGuide.addEventListener('click', (event) => {
      if (event.target && event.target.closest && event.target.closest('[data-wx-close]')) closeWeChatGuide();
    });
    if (wechatCopyLink) wechatCopyLink.addEventListener('click', copyShareUrl);
    document.addEventListener('keydown', (event) => {
      if (!weChatGuideOpen) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeWeChatGuide();
        return;
      }
      if (event.key === 'Tab') trapGuideFocus(event);
    });
  }

  $$('[data-play]').forEach((button) => {
    button.addEventListener('click', (event) => {
      event.preventDefault();
      togglePlay();
    });
  });

  audio.addEventListener('loadedmetadata', syncDuration);
  audio.addEventListener('durationchange', syncDuration);

  audio.addEventListener('play', () => {
    body.classList.add('is-playing');
    updatePlayLabels();
  });
  audio.addEventListener('playing', () => {
    clearPlayWatchdog();
  });
  audio.addEventListener('pause', () => {
    clearPlayWatchdog();
    body.classList.remove('is-playing');
    updatePlayLabels();
  });
  audio.addEventListener('ended', () => {
    playAttempt += 1;
    clearPlayWatchdog();
    body.classList.remove('is-playing');
    updatePlayLabels();
    showToast('燃完了。再来一次？');
    window.setTimeout(() => {
      if (audio.ended) {
        try { audio.currentTime = 0; } catch (error) { /* noop */ }
        updateTransport(true);
      }
    }, 650);
  });
  audio.addEventListener('error', () => {
    if (isWeChat && playAttempt > 0) {
      openWeChatGuide();
    } else if (isFileProtocol) {
      showToast('音频没有加载成功，请用「启动Feng.cmd」打开网站再试。');
    } else {
      showToast('音频加载失败，请刷新页面或换一个浏览器再试。');
    }
  });

  /* ------------------------------------------------------------------------
     Volume
     ------------------------------------------------------------------------ */
  function syncVolumeUI() {
    if (audio.muted) {
      volume.style.setProperty('--p', '0%');
    } else {
      volume.style.setProperty('--p', `${Math.round(audio.volume * 100)}%`);
    }
    body.classList.toggle('is-muted', Boolean(audio.muted));
    muteBtn.setAttribute('aria-pressed', String(Boolean(audio.muted)));
    muteBtn.setAttribute('aria-label', audio.muted ? '取消静音' : '静音');
  }

  volume.value = '0.9';
  audio.volume = 0.9;

  volume.addEventListener('input', () => {
    audio.volume = clamp(parseFloat(volume.value) || 0, 0, 1);
    if (audio.muted && audio.volume > 0) audio.muted = false;
    syncVolumeUI();
  });

  muteBtn.addEventListener('click', () => {
    if (audio.volume === 0 && !audio.muted) {
      audio.volume = 0.8;
      volume.value = '0.8';
      audio.muted = false;
    } else {
      audio.muted = !audio.muted;
    }
    syncVolumeUI();
  });

  /* ------------------------------------------------------------------------
     Transport
     ------------------------------------------------------------------------ */
  let scrubbing = false;
  let lastShownSecond = -1;
  let activeChapter = -2;

  seek.addEventListener('pointerdown', () => { scrubbing = true; });
  window.addEventListener('pointerup', () => { scrubbing = false; });
  window.addEventListener('pointercancel', () => { scrubbing = false; });
  seek.addEventListener('input', () => {
    seekTo(parseFloat(seek.value));
  });

  function updateChapters(time) {
    let index = -1;
    if (time > 0.05 || activeChapter !== -2) {
      for (let i = 0; i < CHAPTER_STARTS.length; i += 1) {
        if (time >= CHAPTER_STARTS[i] - 0.04) index = i;
      }
    }
    if (index === activeChapter) return;
    activeChapter = index;
    chapterButtons.forEach((button, buttonIndex) => {
      const isActive = buttonIndex === index;
      button.classList.toggle('is-active', isActive);
      if (isActive) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  }

  function updateTransport(force = false) {
    const current = clamp(audio.currentTime || 0, 0, duration);
    if (!scrubbing) {
      if (force || seek.value !== String(current)) seek.value = String(current);
    }
    const ratio = duration > 0 ? clamp(current / duration, 0, 1) : 0;
    seek.style.setProperty('--p', `${(ratio * 100).toFixed(2)}%`);
    dockProgress.style.width = `${(ratio * 100).toFixed(2)}%`;

    const second = Math.floor(current);
    if (force || second !== lastShownSecond) {
      lastShownSecond = second;
      curTimeEl.textContent = formatTime(current);
      dockTime.textContent = formatTime(current);
      waveform.setAttribute('aria-valuenow', String(Math.round(current)));
      waveform.setAttribute('aria-valuetext', `${formatTime(current)} / ${formatTime(duration, true)}`);
      updateChapters(current);
    }
  }

  chapterButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const target = parseFloat(button.getAttribute('data-seek')) || 0;
      seekTo(target, { play: true });
    });
  });

  /* ------------------------------------------------------------------------
     Waveform canvas
     ------------------------------------------------------------------------ */
  const waveCtx = waveform.getContext('2d');
  const wave = { width: 0, height: 0, dpr: 1, hover: null, cache: new Map() };

  function barsFor(count) {
    if (wave.cache.has(count)) return wave.cache.get(count);
    const result = new Float32Array(count);
    const total = FENG_WAVE.length;
    for (let i = 0; i < count; i += 1) {
      const start = (i * total) / count;
      const end = ((i + 1) * total) / count;
      let sum = 0;
      let weight = 0;
      for (let j = Math.floor(start); j < Math.ceil(end); j += 1) {
        const overlap = Math.min(end, j + 1) - Math.max(start, j);
        if (overlap > 0) {
          sum += FENG_WAVE[Math.min(total - 1, Math.max(0, j))] * overlap;
          weight += overlap;
        }
      }
      result[i] = weight > 0 ? sum / weight : 0;
    }
    wave.cache.set(count, result);
    return result;
  }

  function resizeWave() {
    const rect = waveform.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (Math.abs(rect.width - wave.width) < 0.5 && Math.abs(rect.height - wave.height) < 0.5 && wave.dpr === dpr) return;
    wave.width = rect.width;
    wave.height = rect.height;
    wave.dpr = dpr;
    waveform.width = Math.round(rect.width * dpr);
    waveform.height = Math.round(rect.height * dpr);
    waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function roundedRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  const waveGradient = { key: '', gradient: null };

  function drawWave(time) {
    const width = wave.width;
    const height = wave.height;
    if (!width || !height) return;
    const ctx = waveCtx;
    ctx.clearRect(0, 0, width, height);

    const compact = width < 520;
    const barCount = Math.round(clamp(width / (compact ? 8 : 10.5), 42, 96));
    const values = barsFor(barCount);
    const gap = compact ? 2 : 3;
    const barWidth = Math.max(1.2, (width - gap * (barCount - 1)) / barCount);
    const centerY = height / 2;
    const maxHeight = height * 0.9;
    const progress = duration > 0 ? clamp((audio.currentTime || 0) / duration, 0, 1) : 0;
    const progressX = progress * width;
    const playing = !audio.paused && !audio.ended;
    const gradientKey = `${width.toFixed(1)}x${height.toFixed(1)}`;
    if (waveGradient.key !== gradientKey) {
      const gradient = ctx.createLinearGradient(0, height * 0.05, 0, height * 0.95);
      gradient.addColorStop(0, '#ffb63a');
      gradient.addColorStop(0.42, '#ff6a13');
      gradient.addColorStop(1, '#f53600');
      waveGradient.key = gradientKey;
      waveGradient.gradient = gradient;
    }

    const dropRatio = duration > 0 ? clamp(3.74 / duration, 0, 1) : 0.0935;
    const dropX = dropRatio * width;
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 106, 25, 0.4)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(dropX + 0.5, 0);
    ctx.lineTo(dropX + 0.5, height);
    ctx.stroke();
    ctx.restore();

    for (let i = 0; i < barCount; i += 1) {
      const base = values[i];
      let live = 0;
      if (playing) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 7.4 + i * 0.58);
        const ripple = 0.5 + 0.5 * Math.sin(time * 3.1 - i * 0.21);
        live = (pulse * levels.energy * 0.72) + (ripple * levels.bass * 0.28);
      }
      const heightFactor = clamp(base * (0.94 + live * 0.2) + (playing ? (base * 0.025 * Math.sin(time * 9 + i)) : 0), 0.06, 1);
      const barHeight = Math.max(3, heightFactor * maxHeight);
      const x = i * (barWidth + gap);
      const y = centerY - barHeight / 2;
      const isPlayed = x + barWidth * 0.5 <= progressX;
      ctx.fillStyle = isPlayed ? waveGradient.gradient : 'rgba(244, 239, 228, 0.17)';
      roundedRect(ctx, x, y, barWidth, barHeight, Math.min(barWidth / 2, 2.6));
      ctx.fill();
    }

    if (wave.hover !== null) {
      const hoverX = wave.hover * width;
      ctx.fillStyle = 'rgba(244, 239, 228, 0.16)';
      ctx.fillRect(hoverX - 0.5, 0, 1, height);
    }

    if (progress > 0.001) {
      ctx.save();
      ctx.shadowColor = 'rgba(255, 110, 25, 0.95)';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ffd199';
      ctx.fillRect(progressX - 0.9, height * 0.045, 1.8, height * 0.91);
      ctx.restore();
      ctx.fillStyle = '#fff7e8';
      ctx.beginPath();
      ctx.arc(progressX, centerY, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function ratioFromPointer(event) {
    const rect = waveform.getBoundingClientRect();
    return clamp((event.clientX - rect.left) / rect.width, 0, 1);
  }

  function showWavePop(ratio, event) {
    const wrap = waveform.parentElement;
    const wrapRect = wrap.getBoundingClientRect();
    const popWidth = 48;
    const localX = clamp(event.clientX - wrapRect.left, popWidth / 2, wrapRect.width - popWidth / 2);
    waveformPop.textContent = formatTime(ratio * duration);
    waveformPop.style.left = `${localX}px`;
    waveformPop.classList.add('is-visible');
  }

  waveform.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    const ratio = ratioFromPointer(event);
    wave.hover = ratio;
    showWavePop(ratio, event);
  });
  waveform.addEventListener('pointerleave', () => {
    wave.hover = null;
    waveformPop.classList.remove('is-visible');
  });
  waveform.addEventListener('click', (event) => {
    const ratio = ratioFromPointer(event);
    seekTo(ratio * duration);
    wave.hover = ratio;
  });
  waveform.addEventListener('keydown', (event) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      togglePlay();
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      seekTo(0);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      seekTo(Math.max(0, duration - 0.1));
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const delta = event.key === 'ArrowLeft' ? -2 : 2;
      seekTo((audio.currentTime || 0) + delta);
    }
  });

  /* ------------------------------------------------------------------------
     Audio → visual levels
     ------------------------------------------------------------------------ */
  function readLevels(dt) {
    let targetEnergy = 0;
    let targetBass = 0;
    let targetMid = 0;
    let targetHigh = 0;

    if (!audio.paused && !audio.ended) {
      if (graphConnected && analyser && freqData && audioCtx) {
        analyser.getByteFrequencyData(freqData);
        const bins = freqData.length;
        const binHz = (audioCtx.sampleRate * 0.5) / bins;
        const band = (low, high) => {
          const from = Math.max(1, Math.floor(low / binHz));
          const to = Math.min(bins - 1, Math.ceil(high / binHz));
          let sum = 0;
          let count = 0;
          for (let i = from; i <= to; i += 1) {
            const value = freqData[i] / 255;
            sum += value * value;
            count += 1;
          }
          return Math.sqrt(sum / Math.max(1, count));
        };
        targetBass = clamp(band(32, 160), 0, 1);
        targetMid = clamp(band(160, 2000), 0, 1);
        targetHigh = clamp(band(2000, 12000) * 1.25, 0, 1);
        targetEnergy = clamp(targetBass * 0.66 + targetMid * 0.3 + targetHigh * 0.16, 0, 1);
        targetEnergy = clamp(Math.pow(targetEnergy, 0.88) * 1.12, 0, 1);
      } else {
        const t = (performance.now() / 1000) + (audio.currentTime || 0);
        const pulse = clamp(0.52 + 0.26 * Math.sin(t * 6.1) + 0.18 * Math.sin(t * 13.7 + 1.2), 0, 1);
        targetEnergy = pulse;
        targetBass = clamp(pulse * 1.05, 0, 1);
        targetMid = clamp(pulse * 0.82, 0, 1);
        targetHigh = clamp(pulse * 0.55, 0, 1);
      }
    }

    const smoothing = 1 - Math.exp(-dt * 7.5);
    levels.energy += (targetEnergy - levels.energy) * smoothing;
    levels.bass += (targetBass - levels.bass) * smoothing;
    levels.mid += (targetMid - levels.mid) * smoothing;
    levels.high += (targetHigh - levels.high) * smoothing;
  }

  /* ------------------------------------------------------------------------
     Wind canvas
     ------------------------------------------------------------------------ */
  const windCanvas = $('#windCanvas');
  const windCtx = windCanvas.getContext('2d');
  const wind = { width: 0, height: 0, dpr: 1, particles: [], visible: true };
  let windTime = 0;
  let windReady = false;

  function resetParticle(particle, fromLeft = false) {
    const w = wind.width;
    const h = wind.height;
    particle.x = fromLeft ? rand(-180, -30) : rand(-40, w + 40);
    particle.y = fromLeft ? rand(h * 0.02, h * 1.02) : rand(-h * 0.02, h * 1.02);
    particle.baseSpeed = rand(0.75, 1.15) * Math.max(120, w * 0.25) + rand(30, 100);
    particle.len = rand(42, 128) * (w < 600 ? 0.85 : 1);
    particle.alpha = rand(0.055, 0.18);
    particle.width = rand(0.55, 1.5);
    particle.seed = rand(0, 30);
    particle.slope = rand(0.07, 0.22);
    particle.warm = Math.random() < 0.28;
  }

  function createParticles() {
    const count = Math.round(clamp((wind.width * wind.height) / 18500, 26, 86));
    wind.particles = Array.from({ length: count }, () => {
      const particle = {};
      resetParticle(particle, false);
      return particle;
    });
  }

  function resizeWind() {
    const rect = windCanvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (Math.abs(rect.width - wind.width) < 0.5 && Math.abs(rect.height - wind.height) < 0.5 && wind.dpr === dpr) return;
    wind.width = rect.width;
    wind.height = rect.height;
    wind.dpr = dpr;
    windCanvas.width = Math.round(rect.width * dpr);
    windCanvas.height = Math.round(rect.height * dpr);
    windCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    createParticles();
    windReady = true;
    if (reducedMotion) drawWind(0);
  }

  function stepWind(dt, time) {
    const energy = levels.energy;
    const w = wind.width;
    const h = wind.height;
    for (const particle of wind.particles) {
      const speed = particle.baseSpeed * (0.6 + energy * 0.72);
      particle.x += speed * dt;
      particle.y += (-speed * 0.14
        + Math.sin(particle.x * 0.0052 + particle.seed + time * 0.55) * 34
        + Math.cos(particle.y * 0.012 + particle.seed * 1.7) * 12) * dt;
      if (particle.x > w + 150 || particle.y < -90) resetParticle(particle, true);
    }
  }

  function drawRibbons(ctx, time) {
    const w = wind.width;
    const h = wind.height;
    const energy = levels.energy;
    const bands = w < 700 ? 3 : 5;
    for (let band = 0; band < bands; band += 1) {
      const base = h * (0.16 + band * 0.17) + Math.sin(time * 0.11 + band) * 14;
      const amp = (w < 700 ? 18 : 38) + energy * 26;
      ctx.beginPath();
      for (let x = -24; x <= w + 24; x += 26) {
        const y = base
          + Math.sin(x * 0.0042 + time * (0.2 + band * 0.045) + band * 1.8) * amp
          + Math.sin(x * 0.011 - time * 0.17 + band) * amp * 0.22
          - x * 0.035;
        if (x === -24) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = band % 3 === 1
        ? `rgba(255, 96, 24, ${0.065 + energy * 0.075})`
        : `rgba(244, 239, 228, ${0.045 + energy * 0.045})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  function drawWind(time) {
    if (!windReady || !wind.width || !wind.height) return;
    const ctx = windCtx;
    const energy = levels.energy;
    ctx.clearRect(0, 0, wind.width, wind.height);
    drawRibbons(ctx, time);

    ctx.save();
    ctx.lineCap = 'round';
    for (const particle of wind.particles) {
      const length = particle.len * (1 + energy * 0.8);
      const curl = Math.sin(particle.x * 0.006 + particle.seed + time * 0.65) * 30
        + Math.sin(particle.y * 0.011 + particle.seed * 2.1) * 10;
      const tailX = particle.x - length;
      const tailY = particle.y + length * particle.slope + curl * 0.42;
      const controlX = particle.x - length * 0.5;
      const controlY = particle.y + length * particle.slope * 0.55 + curl * 0.16;
      const alpha = clamp(particle.alpha * (0.82 + energy * 1.05), 0, 1);
      ctx.beginPath();
      ctx.moveTo(tailX, tailY);
      ctx.quadraticCurveTo(controlX, controlY, particle.x, particle.y);
      ctx.strokeStyle = particle.warm
        ? `rgba(255, 104, 30, ${alpha})`
        : `rgba(244, 239, 228, ${alpha * 0.86})`;
      ctx.lineWidth = particle.width * (1 + energy * 0.55);
      ctx.stroke();
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------------
     Cursor glow
     ------------------------------------------------------------------------ */
  const finePointer = !reducedMotion
    && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0, moved: false };

  function initPointer() {
    if (!finePointer) return;
    pointer.x = window.innerWidth * 0.68;
    pointer.y = window.innerHeight * 0.42;
    pointer.tx = pointer.x;
    pointer.ty = pointer.y;
    body.classList.add('has-pointer');
    window.addEventListener('pointermove', (event) => {
      pointer.tx = event.clientX;
      pointer.ty = event.clientY;
      if (!pointer.moved) {
        pointer.moved = true;
        pointer.x = pointer.tx;
        pointer.y = pointer.ty;
      }
    }, { passive: true });
    window.addEventListener('pointerleave', () => {
      pointer.moved = false;
    });
  }

  function updatePointer() {
    if (!finePointer) return;
    pointer.x += (pointer.tx - pointer.x) * 0.085;
    pointer.y += (pointer.ty - pointer.y) * 0.085;
    cursorGlow.style.transform = `translate3d(${pointer.x.toFixed(2)}px, ${pointer.y.toFixed(2)}px, 0)`;
  }

  /* ------------------------------------------------------------------------
     Reveal on scroll
     ------------------------------------------------------------------------ */
  let revealObserver = null;
  function initReveal() {
    const items = $$('.reveal');
    if (!('IntersectionObserver' in window)) {
      items.forEach((item) => item.classList.add('is-in'));
      return;
    }
    revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -7% 0px' });
    items.forEach((item) => revealObserver.observe(item));
  }

  /* ------------------------------------------------------------------------
     Header / dock / chapter click-away scroll
     ------------------------------------------------------------------------ */
  let scrollTicking = false;
  function updateChrome() {
    const y = window.scrollY || window.pageYOffset || 0;
    header.classList.toggle('is-scrolled', y > 24);
    const loading = body.classList.contains('is-loading');
    const viewport = window.innerHeight;
    const whyTop = (whySection ? whySection.getBoundingClientRect().top : 0) + y;
    const finalTop = (finalSection ? finalSection.getBoundingClientRect().top : Infinity) + y;
    const showAfter = whyTop - viewport * 0.42;
    const hideAfter = finalTop - viewport * 0.72;
    dock.classList.toggle('is-visible', !loading && y > showAfter && y < hideAfter);
  }
  window.addEventListener('scroll', () => {
    if (scrollTicking) return;
    scrollTicking = true;
    window.requestAnimationFrame(() => {
      updateChrome();
      scrollTicking = false;
    });
  }, { passive: true });

  dockUp.addEventListener('click', () => {
    const target = $('#drop');
    if (target) target.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start' });
  });

  /* ------------------------------------------------------------------------
     Keyboard shortcuts
     ------------------------------------------------------------------------ */
  window.addEventListener('keydown', (event) => {
    if (weChatGuideOpen) return;
    const target = event.target;
    const interactive = target && target.closest
      ? target.closest('button, a, input, textarea, select, [role="slider"], [contenteditable="true"]')
      : null;
    if (event.code === 'Space' && !interactive) {
      event.preventDefault();
      togglePlay();
      return;
    }
    if (event.key === 'm' || event.key === 'M') {
      if (interactive) return;
      muteBtn.click();
      return;
    }
    if (!interactive && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 5 : -5;
      seekTo((audio.currentTime || 0) + delta);
    }
  });

  /* ------------------------------------------------------------------------
     Preloader + app start
     ------------------------------------------------------------------------ */
  let loadingFinished = false;
  let loadingStart = performance.now();
  const loadingDuration = reducedMotion ? 260 : 900;

  function finishLoading() {
    if (loadingFinished) return;
    loadingFinished = true;
    body.classList.remove('is-loading');
    body.classList.add('is-ready');
    loader.setAttribute('aria-hidden', 'true');
    window.setTimeout(() => { loader.style.display = 'none'; }, 1300);
    updateChrome();
  }

  function stepLoader(now) {
    if (loadingFinished) return;
    const progress = clamp((now - loadingStart) / loadingDuration, 0, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    loaderBar.style.width = `${(eased * 100).toFixed(1)}%`;
    loaderNum.textContent = pad2(Math.round(eased * 100));
    if (progress < 1) {
      window.requestAnimationFrame(stepLoader);
    } else {
      window.setTimeout(finishLoading, reducedMotion ? 0 : 160);
    }
  }

  /* ------------------------------------------------------------------------
     Resize handling
     ------------------------------------------------------------------------ */
  let resizeRaf = 0;
  function requestLayout() {
    if (resizeRaf) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      resizeWind();
      resizeWave();
      updateChrome();
    });
  }
  window.addEventListener('resize', requestLayout);
  if ('ResizeObserver' in window) {
    const windObserver = new ResizeObserver(() => resizeWind());
    windObserver.observe(windCanvas);
    const waveObserver = new ResizeObserver(() => resizeWave());
    waveObserver.observe(waveform);
  }

  /* ------------------------------------------------------------------------
     Main render loop
     ------------------------------------------------------------------------ */
  let lastFrame = performance.now();

  function frame(now) {
    window.requestAnimationFrame(frame);
    const dt = clamp((now - lastFrame) / 1000, 0.001, 0.05);
    lastFrame = now;

    readLevels(dt);
    if (finePointer) updatePointer();

    if (wind.visible && !document.hidden) {
      if (!reducedMotion) {
        windTime += dt * (0.9 + levels.energy * 0.65);
        stepWind(dt, windTime);
        drawWind(windTime);
      }
    }

    drawWave(now / 1000);
    updateTransport();
  }

  function init() {
    syncDuration();
    syncVolumeUI();
    updatePlayLabels();
    initReveal();
    initPointer();
    windStart();
    resizeWave();
    if (windCanvas) {
      if ('IntersectionObserver' in window) {
        const observer = new IntersectionObserver((entries) => {
          entries.forEach((entry) => { wind.visible = entry.isIntersecting; });
        }, { threshold: 0.01 });
        observer.observe(windCanvas);
      }
    }
    updateChrome();
    loadingStart = performance.now();
    window.requestAnimationFrame(stepLoader);
    lastFrame = performance.now();
    window.requestAnimationFrame(frame);
  }

  function windStart() {
    resizeWind();
    if (!('IntersectionObserver' in window)) wind.visible = true;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
