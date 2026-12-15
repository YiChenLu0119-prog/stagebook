/* Offline Multi-Track Stem Mixer: Local Lead / Harmony / Instrumental Web Audio playback,
   Mute > Solo routing with headroom gain, live peak meters, 100 ms gated RMS loudness scanner,
   and -1 dBFS soft-knee anti-clip mastering limiter. Zero server or network dependencies. */

const StagebookMixer = (() => {
 const STEM_META = Object.freeze([
  { kind: 'lead', label: '主唱', short: 'Lead' },
  { kind: 'harmony', label: '和声', short: 'Harm' },
  { kind: 'instrumental', label: '伴奏', short: 'Inst' }
 ]);

 let audioCtx = null;
 let decodedCache = new Map(); // cacheKey -> AudioBuffer
 let activeBuffers = new Map(); // kind -> AudioBuffer
 let activeSongKey = '';
 let activeRun = null; // { sources, trackGains, trackAnalysers, masterGain, masterAnalyser, dryGain, wetGain, makeupGain, startCtxTime, startOffset, rate }
 let meterFrame = 0;
 let scanResults = new Map(); // songKey -> { rms, peak, gain }
 let pendingStemKind = null;
 let stemLoadGeneration = 0;
 let playGen = 0;
 let stemLoading = false;
 const liveMixerSliders = new WeakSet();

 function ensureContext() {
  if (audioCtx) return audioCtx;
  const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctor) return null;
  audioCtx = new Ctor();
  return audioCtx;
 }

 function currentSongKey(s = show(), q = song()) {
  return s && q ? s.id + '/' + q.id : '';
 }

 function songMix(q = song()) {
  return C.normalizeStemMix(q?.stemMix);
 }

 function attachedStemKinds(q = song()) {
  if (!q?.stems || typeof q.stems !== 'object') return [];
  return C.STEM_KINDS.filter(k => Boolean(q.stems[k]?.file));
 }

 function decodedStemKinds() {
  return C.STEM_KINDS.filter(k => activeBuffers.has(k));
 }

 function effectiveSource(q = song()) {
  const mix = songMix(q);
  const attached = attachedStemKinds(q);
  if (mix.source === 'original') return 'original';
  if (attached.length) return 'stems';
  return 'original';
 }

 function isStemsActive(q = song()) {
  return effectiveSource(q) === 'stems' && activeBuffers.size > 0;
 }

 function stemDuration() {
  let maxDur = 0;
  for (const buf of activeBuffers.values()) {
   if (buf && Number.isFinite(buf.duration)) maxDur = Math.max(maxDur, buf.duration);
  }
  return maxDur;
 }

 // Pure PCM gated RMS scanner (100 ms blocks, -50 dBFS noise gate)
 function analyzeBuffers(entries, limitSec = Infinity) {
  let peak = 0, power = 0, count = 0;
  const valid = entries.filter(([buf, gain]) => buf && gain > 0 && buf.length > 0);
  if (!valid.length) return null;
  const rate = valid[0][0].sampleRate || 44100;
  const blockSize = Math.max(64, Math.round(rate * 0.1));
  const maxFrames = Math.min(
   Number.isFinite(limitSec) ? Math.ceil(limitSec * rate) : Infinity,
   Math.max(...valid.map(([buf]) => buf.length))
  );
  const channels = Math.max(...valid.map(([buf]) => Math.min(2, buf.numberOfChannels || 1)));
  const sum = new Float32Array(blockSize);
  const pcm = valid.map(([buf, gain]) => ({
   ch: [buf.getChannelData(0), buf.getChannelData(Math.min(1, (buf.numberOfChannels || 1) - 1))],
   gain
  }));
  for (let i = 0; i < maxFrames; i += blockSize) {
   const n = Math.min(maxFrames - i, blockSize);
   let energy = 0;
   for (let c = 0; c < channels; c++) {
    sum.fill(0);
    for (const item of pcm) {
     const data = item.ch[c];
     const end = Math.min(n, data.length - i);
     for (let j = 0; j < end; j++) sum[j] += item.gain * data[i + j];
    }
    for (let j = 0; j < n; j++) {
     const v = Math.abs(sum[j]);
     if (v > peak) peak = v;
     energy += sum[j] * sum[j];
    }
   }
   // -50 dBFS gate threshold (10^-5 power)
   if (energy > 0.00001 * n * channels) {
    power += energy;
    count += n * channels;
   }
  }
  if (!count || peak <= 1e-9) return null;
  const rms = 10 * Math.log10(power / count);
  const peakDb = 20 * Math.log10(peak);
  const gain = Math.max(-12, Math.min(6, Math.min(-18 - rms, -1 - peakDb)));
  return { rms, peak: peakDb, gain };
 }

 function createSoftKneeCurve() {
  const start = Math.pow(10, -5 / 20);
  const limit = Math.pow(10, -1 / 20);
  const width = limit - start;
  const curve = new Float32Array(4097);
  for (let i = 0; i < curve.length; i++) {
   const x = (i / 2048) - 1;
   const ax = Math.abs(x);
   curve[i] = ax <= start ? x : Math.sign(x) * (start + width * Math.tanh((ax - start) / width));
  }
  return curve;
 }

 function formatDb(linear) {
  if (!Number.isFinite(linear) || linear < 0.0008) return '−∞';
  return (20 * Math.log10(linear)).toFixed(1).replace('-', '−') + ' dB';
 }

 function readPeak(analyser) {
  if (!analyser) return 0;
  const data = new Float32Array(analyser.fftSize || 1024);
  if (typeof analyser.getFloatTimeDomainData !== 'function') return 0;
  analyser.getFloatTimeDomainData(data);
  let peak = 0;
  for (let i = 0; i < data.length; i++) {
   const a = Math.abs(data[i]);
   if (a > peak) peak = a;
  }
  return peak;
 }

 function stopPlayback() {
  playGen++;
  if (!activeRun) return;
  const run = activeRun;
  activeRun = null;
  for (const src of run.sources) {
   try { src.onended = null; src.stop(); src.disconnect(); } catch {}
  }
  try { run.masterGain.disconnect(); } catch {}
  cancelAnimationFrame(meterFrame);
  meterFrame = 0;
 }

 async function loadStemsForCurrentSong() {
  const gen = ++stemLoadGeneration;
  const s = show(), q = song(), key = currentSongKey(s, q);
  stopPlayback();
  activeBuffers = new Map();
  activeSongKey = key;
  const kinds = attachedStemKinds(q);
  if (!kinds.length) {
   stemLoading = false;
   renderMixerStatus();
   return false;
  }
  const ctx = ensureContext();
  if (!ctx) {
   stemLoading = false;
   renderMixerStatus();
   return false;
  }
  stemLoading = true;
  renderMixerStatus();
  const loaded = new Map();
  for (const kind of kinds) {
   const rel = q.stems[kind].file;
   const assetKey = `shows/${s.id}/songs/${q.id}/${rel}`;
   try {
    const file = await resourceFile(assetKey);
    if (gen !== stemLoadGeneration || key !== currentSongKey()) return false;
    if (!file) continue;
    const cacheKey = assetKey + ':' + (file.size || 0) + ':' + (file.lastModified || 0);
    let buf = decodedCache.get(cacheKey);
    if (!buf) {
     const raw = await file.arrayBuffer();
     if (gen !== stemLoadGeneration || key !== currentSongKey()) return false;
     buf = await ctx.decodeAudioData(raw.slice(0));
     if (gen !== stemLoadGeneration || key !== currentSongKey()) return false;
     decodedCache.set(cacheKey, buf);
     if (decodedCache.size > 12) decodedCache.delete(decodedCache.keys().next().value);
    }
    loaded.set(kind, buf);
   } catch (err) {
    console.warn('Stem decode failed:', kind, err);
   }
  }
  if (gen !== stemLoadGeneration || key !== currentSongKey()) return false;
  activeBuffers = loaded;
  stemLoading = false;
  if (loaded.size && stemDuration() > audioDuration) {
   audioDuration = stemDuration();
  }
  renderMixerStatus();
  refreshMixerDialogUI();
  return loaded.size > 0;
 }

 function applyLiveMix() {
  if (!activeRun || !audioCtx) return;
  const mix = songMix();
  const gains = C.effectiveStemGains(mix, decodedStemKinds());
  const now = audioCtx.currentTime;
  for (const k of C.STEM_KINDS) {
   const node = activeRun.trackGains[k];
   if (node) node.gain.setTargetAtTime(gains[k] * gains.headroomGain, now, 0.015);
  }
  activeRun.masterGain.gain.setTargetAtTime(mix.volume, now, 0.015);
  const scan = scanResults.get(activeSongKey);
  const useMaster = Boolean(mix.master);
  const makeup = useMaster && scan ? Math.pow(10, scan.gain / 20) : 1;
  activeRun.makeupGain.gain.setTargetAtTime(makeup, now, 0.02);
  activeRun.dryGain.gain.setTargetAtTime(useMaster ? 0 : 1, now, 0.02);
  activeRun.wetGain.gain.setTargetAtTime(useMaster ? 1 : 0, now, 0.02);
 }

 async function startPlayback(offsetSec, playbackRate = 1) {
  stopPlayback();
  const gen = ++playGen;
  if (!isStemsActive()) return false;
  const ctx = ensureContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
   try { await ctx.resume(); } catch {}
  }
  if (gen !== playGen || !isStemsActive()) return false;
  const mix = songMix();
  const avail = decodedStemKinds();
  const gains = C.effectiveStemGains(mix, avail);
  const masterInput = ctx.createGain();
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  const makeupGain = ctx.createGain();
  const shaper = ctx.createWaveShaper();
  shaper.curve = createSoftKneeCurve();
  const masterGain = ctx.createGain();
  const masterAnalyser = ctx.createAnalyser();
  masterAnalyser.fftSize = 1024;

  const scan = scanResults.get(activeSongKey);
  const useMaster = Boolean(mix.master);
  makeupGain.gain.value = useMaster && scan ? Math.pow(10, scan.gain / 20) : 1;
  dryGain.gain.value = useMaster ? 0 : 1;
  wetGain.gain.value = useMaster ? 1 : 0;
  masterGain.gain.value = mix.volume;

  masterInput.connect(dryGain).connect(masterGain);
  masterInput.connect(makeupGain).connect(shaper).connect(wetGain).connect(masterGain);
  masterGain.connect(masterAnalyser);
  masterGain.connect(ctx.destination);

  const trackGains = {};
  const trackAnalysers = {};
  const sources = [];
  const safeOffset = Math.max(0, Number(offsetSec) || 0);
  const safeRate = Math.max(0.25, Math.min(2, Number(playbackRate) || 1));
  const startCtxTime = ctx.currentTime + 0.025;

  for (const kind of avail) {
   const buf = activeBuffers.get(kind);
   if (!buf || safeOffset >= buf.duration) continue;
   const g = ctx.createGain();
   g.gain.value = gains[kind] * gains.headroomGain;
   const an = ctx.createAnalyser();
   an.fftSize = 1024;
   g.connect(an);
   g.connect(masterInput);
   const src = ctx.createBufferSource();
   src.buffer = buf;
   src.playbackRate.value = safeRate;
   src.connect(g);
   src.start(startCtxTime, safeOffset);
   trackGains[kind] = g;
   trackAnalysers[kind] = an;
   sources.push(src);
  }
  if (!sources.length) {
   try { masterGain.disconnect(); } catch {}
   return false;
  }
  activeRun = {
   sources, trackGains, trackAnalysers, masterGain, masterAnalyser,
   dryGain, wetGain, makeupGain, startCtxTime, startOffset: safeOffset, rate: safeRate
  };
  startMeterLoop();
  return true;
 }

 function currentPlaybackTime() {
  if (!activeRun || !audioCtx) return null;
  const elapsed = Math.max(0, audioCtx.currentTime - activeRun.startCtxTime);
  return activeRun.startOffset + elapsed * activeRun.rate;
 }

 function updateRate(nextRate) {
  if (!activeRun || !audioCtx) return;
  const nowPos = currentPlaybackTime();
  if (nowPos != null) {
   activeRun.startOffset = nowPos;
   activeRun.startCtxTime = audioCtx.currentTime;
  }
  activeRun.rate = nextRate;
  for (const src of activeRun.sources) {
   try { src.playbackRate.setValueAtTime(nextRate, audioCtx.currentTime); } catch {}
  }
 }

 function scanCurrentLoudness() {
  const avail = decodedStemKinds();
  if (!avail.length) {
   toast(tr('请先导入至少一条本地分轨音频后再扫描响度。'));
   return null;
  }
  const mix = songMix();
  const gains = C.effectiveStemGains(mix, avail);
  const parts = avail.map(k => [activeBuffers.get(k), gains[k] * gains.headroomGain]);
  const res = analyzeBuffers(parts, stemDuration());
  if (!res) {
   toast(tr('当前分轨处于静音状态，无法扫描响度。'));
   return null;
  }
  scanResults.set(activeSongKey, res);
  applyLiveMix();
  refreshMixerDialogUI();
  toast(ui`响度扫描完成：RMS ${res.rms.toFixed(1)} dBFS · 峰值 ${res.peak.toFixed(1)} dBFS`);
  return res;
 }

 function mutateMix(updater) {
  const q = song();
  if (!q) return;
  const next = songMix(q);
  updater(next);
  mutate(() => { q.stemMix = next; }, false);
  applyLiveMix();
  renderMixerStatus();
  refreshMixerDialogUI();
 }

 function applyQuickPreset(preset) {
  mutateMix(m => {
   m.source = 'stems';
   for (const k of C.STEM_KINDS) { m.tracks[k].muted = false; m.tracks[k].solo = false; m.tracks[k].level = 1; }
   if (preset === 'karaoke') { m.tracks.lead.muted = true; }
   else if (preset === 'harmony') { m.tracks.harmony.solo = true; }
   else if (preset === 'lead-focus') { m.tracks.instrumental.level = 0.45; m.tracks.harmony.level = 0.65; }
  });
 }

 async function importStemFile(kind, file) {
  if (!file || !C.STEM_KINDS.includes(kind)) return false;
  const ext = (file.name.split('.').pop() || 'mp3').toLowerCase();
  if (!['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(ext) || !file.size) {
   toast(tr('请选择有效的音频文件（MP3 / WAV / M4A / OGG / FLAC）。'));
   return false;
  }
  const s = show(), q = song();
  if (!s || !q) return false;
  pause();
  const relative = 'assets/' + C.id('stem-' + kind) + '.' + ext;
  const assetKey = `shows/${s.id}/songs/${q.id}/${relative}`;
  mutate(() => {
   pendingAssets.set(assetKey, file);
   q.stems ||= {};
   q.stems[kind] = { file: relative, originalName: file.name };
   if (!q.stemMix) q.stemMix = C.defaultStemMix();
   q.stemMix.source = 'stems';
   if (q.mode === 'steps' && !q.cues.length) q.mode = 'timed';
  }, false);
  scanResults.delete(currentSongKey(s, q));
  await loadStemsForCurrentSong();
  renderAll();
  saveDraft();
  toast(ui`已载入${tr(STEM_META.find(m => m.kind === kind)?.label || kind)}分轨：${file.name}`);
  return true;
 }

 function removeStem(kind) {
  const q = song();
  if (!q?.stems?.[kind]) return;
  pause();
  mutate(() => {
   delete q.stems[kind];
   if (!Object.keys(q.stems).length) delete q.stems;
  }, false);
  scanResults.delete(currentSongKey());
  void loadStemsForCurrentSong().then(() => { renderAll(); refreshMixerDialogUI(); });
 }

 function renderMixerStatus() {
  const btn = $('#mixerButton');
  if (!btn) return;
  const q = song();
  const count = attachedStemKinds(q).length;
  const active = isStemsActive(q);
  btn.classList.toggle('selected', active);
  setText(btn, count ? ui`🎛 混音 (${count})` : tr('🎛 混音台'));
  btn.title = active
   ? tr('多轨混音已启用，点击打开混音台')
   : tr('导入主唱 / 和声 / 伴奏本地分轨，支持静音、独奏与防爆音均衡');
 }

 function startMeterLoop() {
  cancelAnimationFrame(meterFrame);
  const paint = () => {
   if (!activeRun) return;
   const dlg = $('#dialog');
   if (dlg?.open && $('#mixerDialogRoot')) {
    for (const k of C.STEM_KINDS) {
     const pk = readPeak(activeRun.trackAnalysers[k]);
     const bar = $('#mxMeter-' + k);
     const txt = $('#mxPeak-' + k);
     if (bar) bar.style.width = Math.min(100, Math.round(pk * 100)) + '%';
     if (txt) txt.textContent = formatDb(pk);
    }
    const mpk = readPeak(activeRun.masterAnalyser);
    const mbar = $('#mxMeter-master');
    const mtxt = $('#mxPeak-master');
    if (mbar) {
     mbar.style.width = Math.min(100, Math.round(mpk * 100)) + '%';
     mbar.classList.toggle('hot', mpk > 0.89);
    }
    if (mtxt) mtxt.textContent = formatDb(mpk);
   }
   meterFrame = requestAnimationFrame(paint);
  };
  meterFrame = requestAnimationFrame(paint);
 }

 function mixerDialogHTML() {
  const q = song();
  const mix = songMix(q);
  const attached = attachedStemKinds(q);
  const src = effectiveSource(q);
  const scan = scanResults.get(currentSongKey());
  const channels = STEM_META.map(({ kind, label }) => {
   const fileInfo = q?.stems?.[kind];
   const trk = mix.tracks[kind];
   const loaded = activeBuffers.has(kind);
   return `<div class="mx-channel ${fileInfo ? 'has-file' : ''}">
    <div class="mx-ch-head">
     <div class="mx-ch-title"><strong>${esc(tr(label))}</strong><small>${fileInfo ? esc(fileInfo.originalName || fileInfo.file) : esc(tr('未载入本地文件'))}</small></div>
     <div class="mx-ch-files">
      <button type="button" class="tiny" data-mx-import="${kind}">${esc(tr(fileInfo ? '更换' : '导入音轨'))}</button>
      ${fileInfo ? `<button type="button" class="tiny danger" data-mx-remove="${kind}">${esc(tr('移除'))}</button>` : ''}
     </div>
    </div>
    <div class="mx-ch-controls">
     <button type="button" class="mx-ms-btn ${trk.muted ? 'is-mute' : ''}" data-mx-mute="${kind}" aria-pressed="${trk.muted}" ${!fileInfo ? 'disabled' : ''}>M</button>
     <button type="button" class="mx-ms-btn ${trk.solo ? 'is-solo' : ''}" data-mx-solo="${kind}" aria-pressed="${trk.solo}" ${!fileInfo ? 'disabled' : ''}>S</button>
     <input type="range" class="mx-slider" min="0" max="100" value="${Math.round(trk.level * 100)}" data-mx-level="${kind}" aria-label="${esc(tr(label))}" ${!fileInfo ? 'disabled' : ''}>
     <output class="mx-pct" data-mx-pct="${kind}">${Math.round(trk.level * 100)}%</output>
    </div>
    <div class="mx-meter-row">
     <div class="mx-meter"><i id="mxMeter-${kind}" style="width:0%"></i></div>
     <span class="mx-db" id="mxPeak-${kind}">${loaded ? '−∞' : '—'}</span>
    </div>
   </div>`;
  }).join('');
  return `<div id="mixerDialogRoot" class="mx-dialog">
   <div class="mx-toolbar">
    <div class="mx-segmented" role="group" aria-label="${esc(tr('音源模式'))}">
     <button type="button" class="${src === 'stems' ? 'selected' : ''}" data-mx-source="stems" ${!attached.length ? 'disabled' : ''}>${esc(tr('分轨混音'))}</button>
     <button type="button" class="${src === 'original' ? 'selected' : ''}" data-mx-source="original">${esc(tr('原声单轨'))}</button>
    </div>
    <div class="mx-presets">
     <button type="button" class="tiny" data-mx-preset="all" ${!attached.length ? 'disabled' : ''}>${esc(tr('全部'))}</button>
     <button type="button" class="tiny" data-mx-preset="karaoke" ${!attached.length ? 'disabled' : ''}>${esc(tr('纯伴奏'))}</button>
     <button type="button" class="tiny" data-mx-preset="harmony" ${!attached.length ? 'disabled' : ''}>${esc(tr('独奏和声'))}</button>
     <button type="button" class="tiny" data-mx-preset="lead-focus" ${!attached.length ? 'disabled' : ''}>${esc(tr('突显主唱'))}</button>
    </div>
   </div>
   <p class="muted mx-note">${esc(tr('纯本地离线混音：给同一首歌导入对齐的主唱、和声、伴奏文件后，排练播放会自动同步分轨；静音优先于独奏。'))}</p>
   <div class="mx-channels">${channels}</div>
   <section class="mx-master-card">
    <div class="mx-master-head">
     <strong>${esc(tr('总输出 & 防爆音保护'))}</strong>
     <label class="smallcheck"><input type="checkbox" id="mxMasterToggle" ${mix.master ? 'checked' : ''} ${!attached.length ? 'disabled' : ''}><span>${esc(tr('启用软限幅防爆音（-1 dBFS）'))}</span></label>
    </div>
    <div class="mx-ch-controls">
     <span class="mx-master-lbl">${esc(tr('总音量'))}</span>
     <input type="range" class="mx-slider" id="mxMasterVol" min="0" max="100" value="${Math.round(mix.volume * 100)}" ${!attached.length ? 'disabled' : ''}>
     <output class="mx-pct" id="mxMasterPct">${Math.round(mix.volume * 100)}%</output>
     <button type="button" class="tiny" id="mxScanBtn" ${!activeBuffers.size ? 'disabled' : ''}>${esc(tr('扫描响度'))}</button>
    </div>
    <div class="mx-meter-row">
     <div class="mx-meter"><i id="mxMeter-master" style="width:0%"></i></div>
     <span class="mx-db" id="mxPeak-master">−∞</span>
    </div>
    <p class="muted mx-scan-info">${scan
     ? ui`实测响度 RMS ${scan.rms.toFixed(1)} dBFS · 峰值 ${scan.peak.toFixed(1)} dBFS · 自动补偿 ${scan.gain >= 0 ? '+' : ''}${scan.gain.toFixed(1)} dB`
     : esc(tr('点击「扫描响度」自动计算安全增益，切换干湿开关可实时对比。'))}</p>
   </section>
  </div>`;
 }

 function bindMixerDialog() {
  const root = $('#mixerDialogRoot');
  if (!root) return;
  root.onclick = e => {
   const btn = e.target.closest?.('button');
   if (!btn || btn.disabled) return;
   if (btn.dataset.mxImport) {
    pendingStemKind = btn.dataset.mxImport;
    $('#stemAudioInput')?.click();
   } else if (btn.dataset.mxRemove) {
    removeStem(btn.dataset.mxRemove);
   } else if (btn.dataset.mxSource) {
    const targetSrc = btn.dataset.mxSource;
    if (playing) pause();
    mutateMix(m => { m.source = targetSrc; });
    renderAll();
   } else if (btn.dataset.mxPreset) {
    applyQuickPreset(btn.dataset.mxPreset);
   } else if (btn.dataset.mxMute) {
    const k = btn.dataset.mxMute;
    mutateMix(m => { m.tracks[k].muted = !m.tracks[k].muted; });
   } else if (btn.dataset.mxSolo) {
    const k = btn.dataset.mxSolo;
    mutateMix(m => { m.tracks[k].solo = !m.tracks[k].solo; });
   } else if (btn.id === 'mxScanBtn') {
    scanCurrentLoudness();
   }
  };
  root.oninput = e => {
   const input = e.target;
   if (input?.dataset?.mxLevel) {
    const k = input.dataset.mxLevel, val = Math.max(0, Math.min(1, Number(input.value) / 100));
    const q = song();
    if (!q) return;
    if (!liveMixerSliders.has(input)) { snapshot(); liveMixerSliders.add(input); }
    q.stemMix = songMix(q);
    q.stemMix.tracks[k].level = val;
    const pct = root.querySelector(`[data-mx-pct="${k}"]`);
    if (pct) setText(pct, Math.round(val * 100) + '%');
    applyLiveMix();
    changed();
   } else if (input?.id === 'mxMasterVol') {
    const val = Math.max(0, Math.min(1, Number(input.value) / 100));
    const q = song();
    if (!q) return;
    if (!liveMixerSliders.has(input)) { snapshot(); liveMixerSliders.add(input); }
    q.stemMix = songMix(q);
    q.stemMix.volume = val;
    if ($('#mxMasterPct')) setText($('#mxMasterPct'), Math.round(val * 100) + '%');
    applyLiveMix();
    changed();
   }
  };
  root.onchange = e => {
   if (e.target) liveMixerSliders.delete(e.target);
   if (e.target?.id === 'mxMasterToggle') {
    mutateMix(m => { m.master = e.target.checked; });
   }
  };
  root.onpointerup = e => { if (e.target) liveMixerSliders.delete(e.target); };
  root.onfocusout = e => { if (e.target) liveMixerSliders.delete(e.target); };
 }

 function refreshMixerDialogUI() {
  if (!$('#dialog')?.open || !$('#mixerDialogRoot')) return;
  $('#dialogBody').innerHTML = mixerDialogHTML();
  bindMixerDialog();
 }

 function openMixerDialog() {
  modal(tr('多轨伴奏混音台'), mixerDialogHTML());
  bindMixerDialog();
 }

 function handleStemFileInput(file) {
  const kind = pendingStemKind;
  pendingStemKind = null;
  if (kind && file) void importStemFile(kind, file);
 }

 return {
  STEM_META,
  attachedStemKinds,
  decodedStemKinds,
  effectiveSource,
  isStemsActive,
  stemDuration,
  isLoading: () => stemLoading,
  analyzeBuffers,
  formatDb,
  loadStemsForCurrentSong,
  startPlayback,
  stopPlayback,
  currentPlaybackTime,
  updateRate,
  applyLiveMix,
  scanCurrentLoudness,
  importStemFile,
  removeStem,
  renderMixerStatus,
  openMixerDialog,
  handleStemFileInput
 };
})();
globalThis.StagebookMixer = StagebookMixer;
