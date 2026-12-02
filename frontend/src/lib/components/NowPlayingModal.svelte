<script lang="ts">
  import { onDestroy, tick } from "svelte";
  import { fade, scale } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import { playerStore } from "../stores/playerStore";
  import {
    queueStore,
    isAutoplayEnabled,
    toggleAutoplay,
  } from "../stores/queueStore";
  import { userDataStore } from "../stores/userDataStore";
  import {
    isNowPlayingOpen,
    closeNowPlaying,
    toggleEqualizer,
    enterMiniPlayer,
    audioQualityStore,
    showToast,
  } from "../stores/settingsStore";
  import { equalizerStore } from "../stores/equalizerStore";
  import { ambientColorStore } from "../stores/ambientColorStore";
  import {
    openSleepTimerModal,
    sleepTimerRemaining,
  } from "../stores/sleepTimerStore";
  import { offlineStore, handleCoverError } from "../stores/offlineStore";
  import {
    getInitialCoverPresentation,
    analyzeTrackCover,
    type CoverPresentation,
  } from "../utils/imageAspect";
  import { t } from "../stores/i18nStore";

  $: isOpen = $isNowPlayingOpen;
  $: currentTrack = $playerStore.currentTrack;
  let coverPresentation: CoverPresentation = {
    orientation: "square",
    aspectRatio: 1,
    zoomScale: 1,
  };
  let lastCoverKey = "";
  let coverRequestId = 0;

  $: {
    const trackId = currentTrack?.id || "";
    const nextUrl = currentTrack?.thumbnailUrl || "";
    const uploader = currentTrack?.uploaderName || "";
    const key = `${trackId}:${nextUrl}`;
    if (key !== lastCoverKey) {
      lastCoverKey = key;
      const reqId = ++coverRequestId;
      coverPresentation = getInitialCoverPresentation(nextUrl, uploader);
      if (trackId && nextUrl) {
        analyzeTrackCover(trackId, nextUrl, uploader).then((result) => {
          if (reqId === coverRequestId) {
            coverPresentation = result;
          }
        });
      }
    }
  }
  $: stream = $playerStore.streamResult;
  $: isPlaying = $playerStore.isPlaying;
  $: isLoading = $playerStore.isLoading;
  $: duration = $playerStore.duration;
  $: volume = $playerStore.volume;
  $: isMuted = $playerStore.isMuted;
  $: isFav = currentTrack
    ? $userDataStore.favorites.some((f) => f.id === currentTrack?.id)
    : false;
  $: isTrackOffline = currentTrack
    ? $offlineStore.trackIds.has(currentTrack.id)
    : false;
  $: repeatMode = $queueStore.repeatMode;
  $: isShuffle = $queueStore.isShuffle;
  $: queueItems = $queueStore.items;
  $: queueCurrentIndex = $queueStore.currentIndex;
  $: ambient = $ambientColorStore;

  // 60fps smooth scrubber
  let smoothTime = 0;
  let isSeeking = false;
  let scrubRafId: number | null = null;

  function startScrubLoop() {
    if (scrubRafId !== null) return;
    const tickScrub = () => {
      if (!isOpen || !isPlaying || document.hidden) {
        scrubRafId = null;
        return;
      }
      if (!isSeeking) {
        smoothTime = playerStore.getExactCurrentTime();
      }
      scrubRafId = requestAnimationFrame(tickScrub);
    };
    scrubRafId = requestAnimationFrame(tickScrub);
  }

  function stopScrubLoop() {
    if (scrubRafId !== null) {
      cancelAnimationFrame(scrubRafId);
      scrubRafId = null;
    }
  }

  $: if (!isSeeking && (!isPlaying || !isOpen)) {
    smoothTime = $playerStore.currentTime;
  }

  $: if (
    isOpen &&
    isPlaying &&
    typeof document !== "undefined" &&
    !document.hidden
  ) {
    startScrubLoop();
  } else {
    stopScrubLoop();
  }

  $: displayTime = isSeeking
    ? smoothTime
    : isPlaying && isOpen
      ? smoothTime
      : $playerStore.currentTime;
  $: bufferedPercent =
    duration > 0
      ? Math.min(
          100,
          Math.max(0, (($playerStore.bufferedTime || 0) / duration) * 100),
        )
      : 0;
  $: progressPercent =
    duration > 0
      ? Math.min(100, Math.max(0, (displayTime / duration) * 100))
      : 0;
  $: volumePercent = isMuted ? 0 : Math.round(volume * 100);

  // Minimalist Studio Spectrum (Canvas 60fps via AnalyserNode)
  let spectrumCanvas: HTMLCanvasElement | null = null;
  let spectrumRafId: number | null = null;
  let freqData: Uint8Array<ArrayBuffer> | null = null;
  const BAR_COUNT = 40;
  const smoothedBars = new Float32Array(BAR_COUNT);

  function drawRestingSpectrum() {
    if (!spectrumCanvas) return;
    const ctx = spectrumCanvas.getContext("2d");
    if (!ctx) return;
    const w = spectrumCanvas.width;
    const h = spectrumCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const gap = 4;
    const barW = Math.max(2, (w - gap * (BAR_COUNT - 1)) / BAR_COUNT);
    ctx.fillStyle = `rgba(${ambient.rgb}, 0.25)`;

    for (let i = 0; i < BAR_COUNT; i++) {
      const x = i * (barW + gap);
      const barH = 3;
      const y = h - barH;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, 999);
      ctx.fill();
    }
  }

  function startSpectrumLoop() {
    if (spectrumRafId !== null) return;
    const render = () => {
      if (!isOpen || !isPlaying || document.hidden || !spectrumCanvas) {
        spectrumRafId = null;
        if (spectrumCanvas) drawRestingSpectrum();
        return;
      }
      const ctx = spectrumCanvas.getContext("2d");
      const analyser = equalizerStore.getAnalyser();
      if (!ctx) {
        spectrumRafId = null;
        return;
      }

      const w = spectrumCanvas.width;
      const h = spectrumCanvas.height;
      ctx.clearRect(0, 0, w, h);

      if (analyser) {
        if (!freqData || freqData.length !== analyser.frequencyBinCount) {
          freqData = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getByteFrequencyData(freqData);
      }

      const gap = 4;
      const barW = Math.max(2, (w - gap * (BAR_COUNT - 1)) / BAR_COUNT);
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, `rgba(255, 77, 98, 0.95)`);
      grad.addColorStop(0.55, `rgba(${ambient.rgb}, 0.85)`);
      grad.addColorStop(1, `rgba(${ambient.rgb}, 0.35)`);

      const binLimit = freqData
        ? Math.max(BAR_COUNT, Math.floor(freqData.length * 0.72))
        : BAR_COUNT;

      for (let i = 0; i < BAR_COUNT; i++) {
        let norm = 0.08;
        if (freqData) {
          const binIdx = Math.min(
            freqData.length - 1,
            Math.floor((i / BAR_COUNT) * binLimit),
          );
          const raw = freqData[binIdx] / 255;
          norm = Math.max(0.06, Math.pow(raw, 1.15));
        }
        // Smooth rise & fall
        smoothedBars[i] = smoothedBars[i] * 0.68 + norm * 0.32;
        const barH = Math.max(3, smoothedBars[i] * (h - 2));
        const x = i * (barW + gap);
        const y = h - barH;

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, 999);
        ctx.fill();
      }

      spectrumRafId = requestAnimationFrame(render);
    };
    spectrumRafId = requestAnimationFrame(render);
  }

  function stopSpectrumLoop() {
    if (spectrumRafId !== null) {
      cancelAnimationFrame(spectrumRafId);
      spectrumRafId = null;
    }
    drawRestingSpectrum();
  }

  $: if (isOpen && spectrumCanvas) {
    if (isPlaying && typeof document !== "undefined" && !document.hidden) {
      startSpectrumLoop();
    } else {
      stopSpectrumLoop();
    }
  } else {
    stopSpectrumLoop();
  }

  $: if (isOpen && currentTrack) {
    tick().then(() => {
      if (!isPlaying) drawRestingSpectrum();
    });
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopScrubLoop();
      stopSpectrumLoop();
    } else if (isOpen && isPlaying) {
      startScrubLoop();
      startSpectrumLoop();
    }
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityChange);
  }

  onDestroy(() => {
    stopScrubLoop();
    stopSpectrumLoop();
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    }
  });

  function formatTime(sec: number): string {
    if (!sec || isNaN(sec) || sec <= 0) return "00:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }

  let hoverSeekTime: number | null = null;
  let hoverSeekPercent = 0;

  function handleSeekMouseMove(e: MouseEvent) {
    if (!duration || !currentTrack) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    hoverSeekPercent = (offsetX / rect.width) * 100;
    hoverSeekTime = (offsetX / rect.width) * duration;
  }

  function handleSeekMouseLeave() {
    hoverSeekTime = null;
  }

  function handleSeekInput(e: Event) {
    isSeeking = true;
    const val = parseFloat((e.target as HTMLInputElement).value);
    smoothTime = val;
    playerStore.seek(val);
  }

  function handleSeekCommit() {
    isSeeking = false;
  }

  function handleVolumeChange(e: Event) {
    const val = parseFloat((e.target as HTMLInputElement).value);
    playerStore.setVolume(val);
  }

  function handleVolumeWheel(e: WheelEvent) {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? 0.05 : -0.05;
    playerStore.adjustVolume(delta);
  }

  function handleToggleFav() {
    if (!currentTrack) return;
    const wasFav = isFav;
    userDataStore.toggleFavorite(currentTrack);
    showToast(wasFav ? $t("removed_from_favorites") : $t("added_to_favorites"));
  }

  function handleOpenArtist() {
    if (!currentTrack?.uploaderName) return;
    closeNowPlaying();
    window.dispatchEvent(
      new CustomEvent("dengar-search-artist", {
        detail: { artist: currentTrack.uploaderName },
      }),
    );
  }

  function handlePlayQueueItem(index: number) {
    const track = queueStore.jumpToIndex(index);
    if (track) {
      playerStore.playTrack(track, undefined, true);
    }
  }

  function handleRemoveQueueItem(e: MouseEvent, index: number) {
    e.stopPropagation();
    const removedItem = queueItems[index];
    queueStore.removeFromQueue(index);
    if (removedItem) {
      showToast($t("queue_toast_removed"), () => {
        queueStore.addToQueue(removedItem);
      });
    }
  }

  let draggedIndex: number | null = null;
  function handleDragStart(index: number, e: DragEvent) {
    draggedIndex = index;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(index));
    }
  }
  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
  }
  function handleDrop(targetIndex: number, e: DragEvent) {
    e.preventDefault();
    if (draggedIndex !== null && draggedIndex !== targetIndex) {
      queueStore.reorderQueue(draggedIndex, targetIndex);
    }
    draggedIndex = null;
  }
  function handleDragEnd() {
    draggedIndex = null;
  }
</script>

<svelte:window
  on:keydown={(e) => isOpen && e.key === "Escape" && closeNowPlaying()}
/>

{#if isOpen}
  <div
    class="fixed inset-0 z-50 bg-obsidian text-zinc-100 flex flex-col overflow-hidden select-none"
    transition:fade={{ duration: 220 }}
    role="dialog"
    aria-modal="true"
    aria-label="Tampilan Now Playing"
  >
    <!-- Adaptive Ambient Backdrop Layers (Allowed Glassmorphism Slot #1) -->
    <div
      class="absolute inset-0 pointer-events-none transition-all duration-700"
      style="background: radial-gradient(circle at 28% 36%, rgba({ambient.rgb}, 0.24) 0%, rgba({ambient.rgb}, 0.06) 42%, rgba(14, 15, 18, 0.96) 78%);"
    ></div>
    {#if currentTrack?.thumbnailUrl}
      <div
        class="absolute -inset-24 bg-cover bg-center filter blur-[90px] opacity-20 pointer-events-none transition-all duration-700"
        style="background-image: url('{currentTrack.thumbnailUrl}')"
      ></div>
    {/if}
    <div
      class="absolute inset-0 bg-obsidian/65 backdrop-blur-3xl pointer-events-none"
    ></div>

    <!-- Top Header Bar -->
    <header
      class="relative z-10 h-14 px-5 sm:px-8 flex items-center justify-between border-b border-white/[0.06] shrink-0"
      style="--wails-draggable:drag"
    >
      <div class="flex items-center gap-3" style="--wails-draggable:no-drag">
        <button
          type="button"
          class="w-9 h-9 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-300 hover:text-white flex items-center justify-center transition active:scale-95 cursor-pointer"
          on:click={closeNowPlaying}
          title="Tutup Now Playing (Esc)"
          aria-label="Tutup Now Playing"
        >
          <svg
            class="w-4 h-4"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            viewBox="0 0 24 24"
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
        </button>
        <div>
          <span class="text-xs text-muted block">Sedang Diputar</span>
          <span
            class="text-xs font-semibold text-zinc-200 truncate max-w-[220px] sm:max-w-xs block"
          >
            {currentTrack?.uploaderName || "Dengerin Studio"}
          </span>
        </div>
      </div>

      <div class="flex items-center gap-3" style="--wails-draggable:no-drag">
        {#if currentTrack}
          <span
            class="hidden sm:inline-flex items-center gap-1.5 text-xs text-muted tabular-nums"
          >
            <span>
              {stream?.format ||
                ($audioQualityStore === "saver" ? "ECO" : "HQ")}
            </span>
            {#if isTrackOffline}
              <span class="text-emerald-400">• Offline</span>
            {/if}
          </span>
        {/if}

        <button
          type="button"
          class="px-3 py-1.5 rounded-lg bg-surface-elevated hover:bg-surface-highlight text-xs font-medium text-zinc-200 hover:text-white flex items-center gap-1.5 transition cursor-pointer"
          on:click={() => {
            closeNowPlaying();
            enterMiniPlayer();
          }}
          title="Masuk ke Mini Player"
        >
          <svg
            class="w-3.5 h-3.5"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
            <rect x="13" y="13" width="6" height="6" rx="1" fill="currentColor"
            ></rect>
          </svg>
          <span class="hidden sm:inline">Mini Player</span>
        </button>
      </div>
    </header>

    <!-- Main Immersive Split View -->
    <div
      class="relative z-10 flex-1 grid grid-cols-1 lg:grid-cols-12 gap-6 px-5 sm:px-8 py-5 overflow-hidden min-h-0"
      transition:scale={{ start: 0.98, duration: 220, easing: cubicOut }}
    >
      <!-- LEFT: Cover Artwork + Studio Spectrum + Controls -->
      <div
        class="lg:col-span-7 flex flex-col items-center justify-center min-h-0 overflow-y-auto py-2"
      >
        <div class="w-full max-w-lg flex flex-col items-center gap-5">
          <!-- Large Album Artwork (adaptive source landscape, square, or portrait) -->
          <div
            class="relative rounded-xl overflow-hidden bg-surface-elevated shadow-2xl transition-all duration-300 {currentTrack?.thumbnailUrl &&
            coverPresentation.orientation === 'landscape'
              ? 'w-full max-w-[380px] sm:max-w-[440px] xl:max-w-[480px]'
              : currentTrack?.thumbnailUrl &&
                  coverPresentation.orientation === 'portrait'
                ? 'h-60 sm:h-72 xl:h-[330px]'
                : 'w-56 h-56 sm:w-72 sm:h-72 xl:w-[320px] xl:h-[320px]'} {isPlaying
              ? 'scale-100'
              : 'scale-[0.97] opacity-90'}"
            style={currentTrack?.thumbnailUrl &&
            coverPresentation.orientation !== "square"
              ? `aspect-ratio: ${coverPresentation.aspectRatio};`
              : undefined}
          >
            {#if currentTrack?.thumbnailUrl}
              <img
                src={currentTrack.thumbnailUrl}
                alt={currentTrack.title}
                class="w-full h-full object-cover transition-transform duration-300"
                style={coverPresentation.zoomScale > 1.01
                  ? `transform: scale(${coverPresentation.zoomScale});`
                  : undefined}
                on:error={(e) => handleCoverError(e, currentTrack?.id)}
              />
            {:else}
              <div
                class="w-full h-full flex items-center justify-center text-muted"
              >
                <svg class="w-16 h-16" fill="currentColor" viewBox="0 0 24 24">
                  <path
                    d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"
                  />
                </svg>
              </div>
            {/if}
          </div>

          <!-- Minimalist Studio Spectrum (Canvas 60fps) -->
          <div class="w-full max-w-md px-2">
            <canvas
              bind:this={spectrumCanvas}
              width="420"
              height="38"
              class="w-full h-9 block"
              aria-hidden="true"
            ></canvas>
          </div>

          <!-- Track Title, Artist & Favorite -->
          <div class="w-full flex items-center justify-between gap-3 px-1">
            <div class="min-w-0 flex-1">
              <h2
                class="text-lg sm:text-2xl font-bold text-white tracking-tight truncate"
              >
                {currentTrack?.title || $t("no_track_playing")}
              </h2>
              {#if currentTrack?.uploaderName}
                <button
                  type="button"
                  class="text-sm text-zinc-300 hover:text-white hover:underline transition cursor-pointer truncate max-w-full text-left mt-0.5 bg-transparent border-0 p-0"
                  on:click={handleOpenArtist}
                >
                  {currentTrack.uploaderName}
                </button>
              {:else}
                <p class="text-sm text-muted mt-0.5">
                  {$t("select_track_prompt")}
                </p>
              {/if}
            </div>

            {#if currentTrack}
              <button
                type="button"
                class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight flex items-center justify-center transition active:scale-90 cursor-pointer shrink-0"
                on:click={handleToggleFav}
                title={isFav
                  ? $t("removed_from_favorites")
                  : $t("added_to_favorites")}
                aria-label={isFav
                  ? $t("removed_from_favorites")
                  : $t("added_to_favorites")}
              >
                <svg
                  class="w-5 h-5 {isFav
                    ? 'text-crimson-500 fill-current'
                    : 'text-zinc-300'}"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <path
                    d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"
                  ></path>
                </svg>
              </button>
            {/if}
          </div>

          <!-- 60fps Scrubber Bar -->
          <div class="w-full space-y-1.5 px-1">
            <div
              class="relative group py-1.5 flex items-center {!currentTrack
                ? 'opacity-30 pointer-events-none'
                : ''}"
              role="presentation"
              on:mousemove={handleSeekMouseMove}
              on:mouseleave={handleSeekMouseLeave}
            >
              {#if hoverSeekTime !== null && currentTrack && duration > 0}
                <div
                  class="absolute bottom-full mb-1.5 -translate-x-1/2 px-2 py-0.5 rounded-md bg-surface-elevated border border-white/[0.1] text-xs tabular-nums font-medium text-white shadow-xl pointer-events-none z-30"
                  style="left: {hoverSeekPercent}%"
                >
                  {formatTime(hoverSeekTime)}
                </div>
              {/if}
              <div
                class="h-1.5 w-full bg-surface-highlight rounded-full overflow-hidden group-hover:h-2 transition-all relative"
              >
                <div
                  class="absolute top-0 bottom-0 left-0 bg-white/30 rounded-full pointer-events-none"
                  style="width: {bufferedPercent}%"
                ></div>
                <div
                  class="absolute top-0 bottom-0 left-0 h-full bg-crimson-500 group-hover:bg-crimson-400 rounded-full transition-colors pointer-events-none"
                  style="width: {progressPercent}%"
                ></div>
              </div>
              <input
                type="range"
                class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                min="0"
                max={duration || 100}
                step="0.05"
                value={displayTime}
                on:input={handleSeekInput}
                on:change={handleSeekCommit}
                disabled={!currentTrack || duration <= 0}
                aria-label="Posisi Durasi Lagu"
              />
            </div>

            <div
              class="flex items-center justify-between text-xs tabular-nums text-muted"
            >
              <span class="text-zinc-200">{formatTime(displayTime)}</span>
              <span>{formatTime(duration)}</span>
            </div>
          </div>

          <!-- Primary Playback Controls -->
          <div class="w-full flex items-center justify-between gap-2 px-1">
            <!-- Shuffle -->
            <button
              type="button"
              disabled={!currentTrack}
              class="p-2 rounded-full transition relative active:scale-95 {!currentTrack
                ? 'opacity-25 cursor-not-allowed'
                : isShuffle
                  ? 'text-crimson-400 bg-crimson-500/15 cursor-pointer'
                  : 'text-zinc-400 hover:text-white hover:bg-surface-elevated cursor-pointer'}"
              on:click={queueStore.toggleShuffle}
              title={isShuffle ? "Putar Acak: Aktif" : "Putar Acak: Nonaktif"}
              aria-label={isShuffle
                ? "Putar Acak: Aktif"
                : "Putar Acak: Nonaktif"}
            >
              <svg
                class="w-4 h-4"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                viewBox="0 0 24 24"
              >
                <polyline points="16 3 21 3 21 8"></polyline>
                <line x1="4" y1="20" x2="21" y2="3"></line>
                <polyline points="21 16 21 21 16 21"></polyline>
                <line x1="15" y1="15" x2="21" y2="21"></line>
                <line x1="4" y1="4" x2="9" y2="9"></line>
              </svg>
            </button>

            <div class="flex items-center gap-4">
              <button
                type="button"
                disabled={!currentTrack}
                class="p-2.5 rounded-full text-zinc-200 hover:text-white hover:bg-surface-elevated transition active:scale-90 disabled:opacity-25 cursor-pointer"
                on:click={playerStore.playPrev}
                title="Lagu Sebelumnya (J)"
                aria-label="Lagu sebelumnya"
              >
                <svg class="w-5 h-5 fill-current" viewBox="0 0 24 24">
                  <polygon points="19 20 9 12 19 4 19 20"></polygon>
                  <line
                    stroke="currentColor"
                    stroke-width="2.5"
                    x1="5"
                    x2="5"
                    y1="19"
                    y2="5"
                  ></line>
                </svg>
              </button>

              <button
                type="button"
                disabled={!currentTrack && queueItems.length === 0}
                class="w-14 h-14 rounded-full bg-crimson-500 hover:bg-crimson-600 text-white flex items-center justify-center transition hover:scale-105 active:scale-95 disabled:opacity-40 cursor-pointer"
                on:click={playerStore.togglePlay}
                title="Play / Pause (Spasi)"
                aria-label={isPlaying ? "Jeda" : "Putar"}
              >
                {#if isLoading && currentTrack}
                  <div
                    class="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin"
                  ></div>
                {:else if isPlaying}
                  <svg class="w-6 h-6 fill-current" viewBox="0 0 24 24">
                    <rect height="14" width="4" x="6" y="5"></rect>
                    <rect height="14" width="4" x="14" y="5"></rect>
                  </svg>
                {:else}
                  <svg class="w-6 h-6 fill-current ml-0.5" viewBox="0 0 24 24">
                    <polygon points="5 3 19 12 5 21 5 3"></polygon>
                  </svg>
                {/if}
              </button>

              <button
                type="button"
                disabled={!currentTrack && queueItems.length === 0}
                class="p-2.5 rounded-full text-zinc-200 hover:text-white hover:bg-surface-elevated transition active:scale-90 disabled:opacity-25 cursor-pointer"
                on:click={playerStore.playNext}
                title="Lagu Selanjutnya (L)"
                aria-label="Lagu selanjutnya"
              >
                <svg class="w-5 h-5 fill-current" viewBox="0 0 24 24">
                  <polygon points="5 4 15 12 5 20 5 4"></polygon>
                  <line
                    stroke="currentColor"
                    stroke-width="2.5"
                    x1="19"
                    x2="19"
                    y1="5"
                    y2="19"
                  ></line>
                </svg>
              </button>
            </div>

            <!-- Repeat -->
            <button
              type="button"
              disabled={!currentTrack}
              class="p-2 rounded-full transition relative active:scale-95 {!currentTrack
                ? 'opacity-25 cursor-not-allowed'
                : repeatMode !== 'off'
                  ? 'text-crimson-400 bg-crimson-500/15 cursor-pointer'
                  : 'text-zinc-400 hover:text-white hover:bg-surface-elevated cursor-pointer'}"
              on:click={queueStore.cycleRepeat}
              title={repeatMode === "one"
                ? "Ulangi: Satu Lagu"
                : repeatMode === "all"
                  ? "Ulangi: Semua Lagu"
                  : "Ulangi: Mati"}
              aria-label={repeatMode === "one"
                ? "Ulangi: Satu Lagu"
                : repeatMode === "all"
                  ? "Ulangi: Semua Lagu"
                  : "Ulangi: Mati"}
            >
              <svg
                class="w-4 h-4"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                viewBox="0 0 24 24"
              >
                <polyline points="17 1 21 5 17 9"></polyline>
                <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
                <polyline points="7 23 3 19 7 15"></polyline>
                <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
              </svg>
              {#if repeatMode === "one" && currentTrack}
                <span
                  class="absolute top-0.5 right-0.5 text-[11px] font-bold tabular-nums leading-none text-crimson-400"
                >
                  1
                </span>
              {/if}
            </button>
          </div>

          <!-- Utility Row: Volume + EQ + Sleep Timer -->
          <div class="w-full flex items-center justify-between gap-3 pt-1 px-1">
            <div
              class="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface-elevated flex-1 max-w-[220px]"
              on:wheel={handleVolumeWheel}
            >
              <button
                type="button"
                class="text-zinc-300 hover:text-white cursor-pointer"
                on:click={playerStore.toggleMute}
                aria-label={isMuted ? "Bunyikan" : "Bisukan"}
              >
                <svg
                  class="w-4 h-4 {isMuted || volume === 0
                    ? 'text-crimson-400'
                    : ''}"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
                  {#if isMuted || volume === 0}
                    <line x1="23" y1="9" x2="17" y2="15"></line>
                    <line x1="17" y1="9" x2="23" y2="15"></line>
                  {:else}
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
                  {/if}
                </svg>
              </button>
              <div class="relative flex-1 py-1 flex items-center">
                <div
                  class="h-1 w-full bg-surface-highlight rounded-full overflow-hidden"
                >
                  <div
                    class="h-full bg-crimson-500 rounded-full"
                    style="width: {volumePercent}%"
                  ></div>
                </div>
                <input
                  type="range"
                  class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  min="0"
                  max="1"
                  step="0.01"
                  value={isMuted ? 0 : volume}
                  on:input={handleVolumeChange}
                  aria-label="Volume"
                />
              </div>
              <span class="text-xs tabular-nums text-muted w-9 text-right">
                {volumePercent}%
              </span>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                class="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 {$equalizerStore.isEnabled
                  ? 'bg-crimson-500/20 text-crimson-300'
                  : 'bg-surface-elevated text-zinc-300 hover:bg-surface-highlight'}"
                on:click={toggleEqualizer}
              >
                <span>EQ</span>
              </button>

              <button
                type="button"
                class="px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5 {$sleepTimerRemaining !==
                null
                  ? 'bg-crimson-500/20 text-crimson-300'
                  : 'bg-surface-elevated text-zinc-300 hover:bg-surface-highlight'}"
                on:click={openSleepTimerModal}
              >
                <svg
                  class="w-3.5 h-3.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"
                  ></path>
                </svg>
                <span class="tabular-nums">
                  {$sleepTimerRemaining !== null
                    ? `${Math.ceil($sleepTimerRemaining / 60)}m`
                    : "Timer"}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- RIGHT: Interactive Up Next Queue -->
      <div
        class="lg:col-span-5 flex flex-col bg-surface/90 border border-white/[0.08] rounded-xl overflow-hidden min-h-0"
      >
        <div
          class="px-5 py-3.5 border-b border-white/[0.06] flex items-center justify-between gap-2 shrink-0 bg-surface"
        >
          <div class="flex items-center gap-2">
            <h3 class="text-sm font-bold text-white">{$t("queue_title")}</h3>
            <span class="text-xs tabular-nums text-muted">
              ({queueItems.length})
            </span>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer {$isAutoplayEnabled
                ? 'bg-crimson-500/20 text-crimson-300'
                : 'bg-surface-elevated text-zinc-400 hover:text-white'}"
              on:click={toggleAutoplay}
            >
              {$t("queue_autoplay")}
            </button>
            {#if queueItems.length > 1 && queueCurrentIndex >= 0}
              <button
                type="button"
                class="px-2.5 py-1 rounded-md text-xs font-medium text-zinc-400 hover:text-white hover:bg-surface-elevated transition-colors cursor-pointer"
                on:click={queueStore.clearUpcomingQueue}
              >
                {$t("queue_clear_upcoming")}
              </button>
            {/if}
          </div>
        </div>

        <div class="flex-1 overflow-y-auto p-3 space-y-1">
          {#if queueItems.length === 0}
            <div
              class="h-full min-h-[200px] flex flex-col items-center justify-center text-center text-muted p-6"
            >
              <p class="text-xs font-semibold text-zinc-200">
                {$t("queue_empty")}
              </p>
              <span class="text-xs mt-1">{$t("queue_empty_tip")}</span>
            </div>
          {:else}
            {#each queueItems as item, i (item.id + "-" + i)}
              <div
                class="group relative flex items-center gap-3 px-2.5 py-2 rounded-lg transition-colors {i ===
                queueCurrentIndex
                  ? 'bg-surface-highlight'
                  : 'hover:bg-surface-elevated'} {draggedIndex === i
                  ? 'opacity-40'
                  : ''}"
                draggable="true"
                on:dragstart={(e) => handleDragStart(i, e)}
                on:dragover={handleDragOver}
                on:drop={(e) => handleDrop(i, e)}
                on:dragend={handleDragEnd}
                role="presentation"
              >
                <button
                  type="button"
                  class="absolute inset-0 z-0 rounded-lg cursor-pointer bg-transparent border-0"
                  on:click={() => handlePlayQueueItem(i)}
                  aria-label="Putar {item.title}"
                ></button>

                <div
                  class="w-5 flex items-center justify-center shrink-0 relative z-10 pointer-events-none"
                >
                  {#if i === queueCurrentIndex && isPlaying}
                    <div class="flex items-end gap-0.5 h-3.5">
                      <span
                        class="inline-block w-0.5 h-2.5 bg-crimson-400 rounded-xs animate-eq-bar animate-eq-bar-1"
                      ></span>
                      <span
                        class="inline-block w-0.5 h-3.5 bg-crimson-500 rounded-xs animate-eq-bar animate-eq-bar-2"
                      ></span>
                      <span
                        class="inline-block w-0.5 h-2.5 bg-crimson-400 rounded-xs animate-eq-bar animate-eq-bar-3"
                      ></span>
                    </div>
                  {:else if i === queueCurrentIndex}
                    <svg
                      class="w-3.5 h-3.5 text-crimson-400 fill-current"
                      viewBox="0 0 24 24"
                    >
                      <polygon points="6 3 20 12 6 21 6 3"></polygon>
                    </svg>
                  {:else}
                    <span class="text-xs tabular-nums text-muted">{i + 1}</span>
                  {/if}
                </div>

                <div
                  class="w-10 h-10 rounded-md overflow-hidden bg-surface-highlight shrink-0 relative z-10 pointer-events-none"
                >
                  {#if item.thumbnailUrl}
                    <img
                      src={item.thumbnailUrl}
                      alt={item.title}
                      width="40"
                      height="40"
                      class="w-full h-full object-cover"
                      on:error={(e) => handleCoverError(e, item.id)}
                    />
                  {/if}
                </div>

                <div class="min-w-0 flex-1 relative z-10 pointer-events-none">
                  <p
                    class="text-xs font-semibold truncate {i ===
                    queueCurrentIndex
                      ? 'text-crimson-400'
                      : 'text-zinc-100'}"
                  >
                    {item.title}
                  </p>
                  <p class="text-xs text-zinc-400 truncate">
                    {item.uploaderName}
                  </p>
                </div>

                <span
                  class="text-xs tabular-nums text-muted shrink-0 group-hover:hidden relative z-10 pointer-events-none"
                >
                  {item.durationFormatted || ""}
                </span>
                <button
                  type="button"
                  class="relative z-10 p-1 text-muted hover:text-crimson-400 rounded-md hidden group-hover:flex cursor-pointer"
                  on:click|stopPropagation={(e) => handleRemoveQueueItem(e, i)}
                  title={$t("queue_remove_tip")}
                  aria-label={$t("queue_remove_tip")}
                >
                  <svg
                    class="w-3.5 h-3.5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                  >
                    <line x1="18" y1="6" x2="6" y2="18"></line>
                    <line x1="6" y1="6" x2="18" y2="18"></line>
                  </svg>
                </button>
              </div>
            {/each}
          {/if}
        </div>
      </div>
    </div>
  </div>
{/if}
