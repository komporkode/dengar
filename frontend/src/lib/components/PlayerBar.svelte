<script lang="ts">
  import { onDestroy } from 'svelte'
  import { playerStore } from '../stores/playerStore'
  import { queueStore } from '../stores/queueStore'
  import { userDataStore } from '../stores/userDataStore'
  import {
    showToast,
    enterMiniPlayer,
    toggleNowPlaying,
    isNowPlayingOpen,
    toggleEqualizer,
  } from '../stores/settingsStore'
  import { t } from '../stores/i18nStore'
  import { equalizerStore } from '../stores/equalizerStore'
  import { openSleepTimerModal, sleepTimerRemaining } from '../stores/sleepTimerStore'
  import { offlineStore, handleCoverError } from '../stores/offlineStore'

  $: currentTrack = $playerStore.currentTrack
  $: isPlaying = $playerStore.isPlaying
  $: currentTime = $playerStore.currentTime
  $: duration = $playerStore.duration
  $: volume = $playerStore.volume
  $: isMuted = $playerStore.isMuted
  $: isLoading = $playerStore.isLoading
  $: isFav = currentTrack ? $userDataStore.favorites.some(f => f.id === currentTrack?.id) : false
  $: isTrackOffline = currentTrack ? $offlineStore.trackIds.has(currentTrack.id) : false

  $: repeatMode = $queueStore.repeatMode
  $: isShuffle = $queueStore.isShuffle

  // 60fps smooth scrubber interpolation while playing
  let smoothTime = 0
  let isSeeking = false
  let scrubRafId: number | null = null

  function startScrubLoop() {
    if (scrubRafId !== null) return
    const tickScrub = () => {
      if (!isPlaying || $isNowPlayingOpen || document.hidden) {
        scrubRafId = null
        return
      }
      if (!isSeeking) {
        smoothTime = playerStore.getExactCurrentTime()
      }
      scrubRafId = requestAnimationFrame(tickScrub)
    }
    scrubRafId = requestAnimationFrame(tickScrub)
  }

  function stopScrubLoop() {
    if (scrubRafId !== null) {
      cancelAnimationFrame(scrubRafId)
      scrubRafId = null
    }
  }

  $: if (!isSeeking && (!isPlaying || $isNowPlayingOpen)) {
    smoothTime = currentTime
  }

  $: if (isPlaying && !$isNowPlayingOpen && typeof document !== 'undefined' && !document.hidden) {
    startScrubLoop()
  } else {
    stopScrubLoop()
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      stopScrubLoop()
    } else if (isPlaying && !$isNowPlayingOpen) {
      startScrubLoop()
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange)
  }

  onDestroy(() => {
    stopScrubLoop()
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange)
    }
  })

  $: displayTime = isSeeking ? smoothTime : (isPlaying && !$isNowPlayingOpen ? smoothTime : currentTime)
  $: bufferedPercent = duration > 0 ? Math.min(100, Math.max(0, (($playerStore.bufferedTime || 0) / duration) * 100)) : 0
  $: progressPercent = duration > 0 ? Math.min(100, Math.max(0, (displayTime / duration) * 100)) : 0
  $: volumePercent = isMuted ? 0 : Math.round(volume * 100)

  function handleVolumeWheel(e: WheelEvent) {
    e.preventDefault()
    const delta = e.deltaY < 0 ? 0.05 : -0.05
    playerStore.adjustVolume(delta)
  }

  function handleSeek(e: Event) {
    isSeeking = true
    const val = parseFloat((e.target as HTMLInputElement).value)
    smoothTime = val
    playerStore.seek(val)
  }

  function handleSeekCommit() {
    isSeeking = false
  }

  function handleVolumeChange(e: Event) {
    const val = parseFloat((e.target as HTMLInputElement).value)
    playerStore.setVolume(val)
  }

  function handleToggleFav() {
    if (!currentTrack) return
    const wasFav = isFav
    userDataStore.toggleFavorite(currentTrack)
    showToast(wasFav ? $t('removed_from_favorites') : $t('added_to_favorites'))
  }

  let hoverSeekTime: number | null = null
  let hoverSeekPercent = 0

  function handleSeekMouseMove(e: MouseEvent) {
    if (!duration || !currentTrack) return
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const offsetX = Math.max(0, Math.min(e.clientX - rect.left, rect.width))
    hoverSeekPercent = (offsetX / rect.width) * 100
    hoverSeekTime = (offsetX / rect.width) * duration
  }

  function handleSeekMouseLeave() {
    hoverSeekTime = null
  }

  function formatTime(sec: number): string {
    if (!sec || isNaN(sec) || sec <= 0) return '00:00'
    const m = Math.floor(sec / 60)
    const s = Math.floor(sec % 60)
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`
  }
</script>

<!-- Docked Native Desktop Player Bar -->
<footer
  class="shrink-0 relative z-30 bg-surface border-t border-white/[0.08] select-none px-4 sm:px-5 h-[84px] flex items-center justify-between gap-3 sm:gap-4"
  on:wheel={handleVolumeWheel}
>
  {#if $playerStore.error}
    <div class="absolute bottom-full left-4 right-4 mb-2 z-40 flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-surface-elevated border border-crimson-500/40 shadow-xl text-xs text-white">
      <div class="flex items-center gap-2 min-w-0">
        {#if $playerStore.autoRetryAction === 'retry'}
          <svg class="w-4 h-4 text-amber-400 animate-spin shrink-0" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
            <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
          </svg>
          <span class="truncate text-zinc-200">
            Koneksi server terganggu. Menghubungkan ke server cadangan dalam <span class="font-bold text-amber-300">{$playerStore.autoRetryCountdown ?? 3}s</span>...
          </span>
        {:else if $playerStore.autoRetryAction === 'skip'}
          <svg class="w-4 h-4 text-crimson-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path d="M13 5l7 7-7 7M5 5l7 7-7 7"></path>
          </svg>
          <span class="truncate text-zinc-200">
            Lagu tidak dapat diputar dari server. Memutar lagu berikutnya dalam <span class="font-bold text-crimson-300">{$playerStore.autoRetryCountdown ?? 3}s</span>...
          </span>
        {:else}
          <svg class="w-4 h-4 text-crimson-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="12" y1="8" x2="12" y2="12"></line>
            <line x1="12" y1="16" x2="12.01" y2="16"></line>
          </svg>
          <span class="truncate text-zinc-200">{$playerStore.error}</span>
        {/if}
      </div>
      <div class="flex items-center gap-2 shrink-0">
        {#if $playerStore.autoRetryAction === 'retry'}
          <button
            class="px-2.5 py-1 rounded-lg bg-crimson-600 hover:bg-crimson-500 text-white font-medium text-[11px] transition active:scale-95 cursor-pointer shadow-sm flex items-center gap-1.5"
            on:click={() => playerStore.retryWithDifferentSource()}
            title="Coba hubungkan ulang sekarang tanpa menunggu"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
              <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
            </svg>
            Coba Sekarang
          </button>
          <button
            class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200 text-[11px] transition active:scale-95 cursor-pointer"
            on:click={() => { playerStore.cancelAutoRetry(); playerStore.clearError(); playerStore.playNext(); }}
            title="Lewati lagu ini langsung"
          >
            Lewati
          </button>
        {:else if $playerStore.autoRetryAction === 'skip'}
          <button
            class="px-2.5 py-1 rounded-lg bg-crimson-600 hover:bg-crimson-500 text-white font-medium text-[11px] transition active:scale-95 cursor-pointer shadow-sm flex items-center gap-1.5"
            on:click={() => { playerStore.cancelAutoRetry(); playerStore.clearError(); playerStore.playNext(); }}
            title="Lewati langsung sekarang"
          >
            Lewati Sekarang
          </button>
          <button
            class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200 text-[11px] transition active:scale-95 cursor-pointer"
            on:click={() => playerStore.retryWithDifferentSource()}
            title="Coba cari server pemutar lagi"
          >
            Coba Lagi
          </button>
        {:else}
          <button
            class="px-2.5 py-1 rounded-lg bg-crimson-600 hover:bg-crimson-500 text-white font-medium text-[11px] transition active:scale-95 cursor-pointer shadow-sm flex items-center gap-1.5"
            on:click={() => playerStore.retryWithDifferentSource()}
            title="Coba cari server pemutar lain"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24">
              <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"></path>
            </svg>
            Ganti Sumber
          </button>
          <button
            class="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-zinc-200 text-[11px] transition active:scale-95 cursor-pointer"
            on:click={() => { playerStore.clearError(); playerStore.playNext(); }}
            title="Lewati lagu yang bermasalah ini"
          >
            Lewati
          </button>
        {/if}
        <button
          class="p-1 text-zinc-400 hover:text-white transition cursor-pointer"
          on:click={() => { playerStore.cancelAutoRetry(); playerStore.clearError(); }}
          title="Tutup pesan"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
    </div>
  {/if}

    <!-- Sisi Kiri: Sampul lagu, judul, artis & favorit -->
    <div class="flex items-center gap-3 min-w-0 w-[220px] sm:w-[260px] md:w-[290px] shrink-0">
      <button
        type="button"
        disabled={!currentTrack}
        class="group relative w-12 h-12 rounded-md overflow-hidden shrink-0 bg-surface-elevated flex items-center justify-center p-0 {currentTrack ? 'cursor-pointer' : 'cursor-default'}"
        on:click={() => currentTrack && toggleNowPlaying()}
        title={currentTrack ? 'Buka Now Playing (Immersive)' : ''}
        aria-label={currentTrack ? 'Buka tampilan Now Playing' : 'Sampul lagu'}
      >
        {#if currentTrack?.thumbnailUrl}
          <img
            alt={currentTrack.title}
            width="48"
            height="48"
            class="w-full h-full object-cover"
            src={currentTrack.thumbnailUrl}
            on:error={(e) => handleCoverError(e, currentTrack?.id)}
          />
          <div class="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
            <svg class="w-4 h-4 text-white" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
              <polyline points="15 3 21 3 21 9"></polyline>
              <polyline points="9 21 3 21 3 15"></polyline>
              <line x1="21" y1="3" x2="14" y2="10"></line>
              <line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
          </div>
        {:else}
          <svg class="w-5 h-5 text-muted" fill="currentColor" viewBox="0 0 24 24">
            <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
          </svg>
        {/if}
      </button>

      <div class="min-w-0 flex-1 flex flex-col justify-center">
        {#if currentTrack}
          <div class="flex items-center gap-1.5 min-w-0">
            <h4 class="text-sm font-semibold text-zinc-100 truncate" title={currentTrack.title}>
              {currentTrack.title}
            </h4>
            {#if isTrackOffline}
              <svg
                class="w-3.5 h-3.5 text-emerald-400 shrink-0"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                viewBox="0 0 24 24"
                aria-label="Tersimpan offline"
              >
                <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                <polyline points="22 4 12 14.01 9 11.01"></polyline>
              </svg>
            {/if}
          </div>
          <button
            type="button"
            class="text-xs text-zinc-400 truncate hover:text-zinc-100 hover:underline cursor-pointer transition-colors text-left p-0 bg-transparent border-0"
            title={`Lihat halaman artis ${currentTrack.uploaderName}`}
            on:click={() => {
              if (currentTrack?.uploaderName) {
                window.dispatchEvent(
                  new CustomEvent('dengar-search-artist', {
                    detail: { artist: currentTrack.uploaderName },
                  })
                )
              }
            }}
          >
            {currentTrack.uploaderName}
          </button>
        {:else}
          <span class="text-xs font-medium text-zinc-300">{$t('no_track_playing')}</span>
          <span class="text-xs text-muted hidden sm:inline truncate">{$t('select_track_prompt')}</span>
        {/if}
      </div>

      {#if currentTrack}
        <button
          type="button"
          class="p-1.5 rounded-md transition active:scale-95 shrink-0 cursor-pointer {isFav ? 'text-crimson-500 hover:text-crimson-400' : 'text-zinc-400 hover:text-white'}"
          on:click={handleToggleFav}
          title={isFav ? 'Hapus dari favorit' : 'Tambah ke favorit'}
          aria-label={isFav ? 'Hapus dari favorit' : 'Tambah ke favorit'}
        >
          <svg class="w-4 h-4 {isFav ? 'fill-current' : ''}" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
          </svg>
        </button>
      {/if}
    </div>

    <!-- Bagian Tengah: Kontrol playback ergonomis, dual time indicator, & smooth scrub bar -->
    <div class="flex flex-col items-center justify-center flex-1 max-w-xl px-2 min-w-0">
      <!-- Playback Control Buttons -->
      <div class="flex items-center gap-3 sm:gap-4 mb-1">
        <!-- Shuffle -->
        <button
          type="button"
          disabled={!currentTrack}
          class="p-1.5 transition relative active:scale-95 hidden sm:block {!currentTrack ? 'opacity-30 cursor-not-allowed pointer-events-none text-muted' : isShuffle ? 'text-crimson-400 cursor-pointer' : 'text-zinc-400 hover:text-white cursor-pointer'}"
          on:click={queueStore.toggleShuffle}
          title={!currentTrack ? 'Pilih lagu untuk acak putar' : isShuffle ? 'Putar Acak: Aktif' : 'Putar Acak: Nonaktif'}
          aria-label={isShuffle ? 'Putar acak aktif' : 'Putar acak nonaktif'}
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <polyline points="16 3 21 3 21 8"></polyline>
            <line x1="4" y1="20" x2="21" y2="3"></line>
            <polyline points="21 16 21 21 16 21"></polyline>
            <line x1="15" y1="15" x2="21" y2="21"></line>
            <line x1="4" y1="4" x2="9" y2="9"></line>
          </svg>
        </button>

        <!-- Previous -->
        <button
          type="button"
          disabled={!currentTrack}
          class="p-1.5 transition active:scale-90 {!currentTrack ? 'opacity-30 cursor-not-allowed pointer-events-none text-muted' : 'text-zinc-300 hover:text-white cursor-pointer'}"
          on:click={playerStore.playPrev}
          title={!currentTrack ? '' : 'Lagu Sebelumnya (J)'}
          aria-label="Lagu sebelumnya"
        >
          <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
            <polygon points="19 20 9 12 19 4 19 20"></polygon>
            <line stroke="currentColor" stroke-width="2.5" x1="5" x2="5" y1="19" y2="5"></line>
          </svg>
        </button>

        <!-- Play / Pause Circle Button -->
        <button
          type="button"
          disabled={!currentTrack && $queueStore.items.length === 0}
          class="w-9 h-9 rounded-full flex items-center justify-center transition duration-150 shrink-0 {!currentTrack && $queueStore.items.length === 0
            ? 'bg-surface-highlight text-muted cursor-not-allowed'
            : 'bg-crimson-500 hover:bg-crimson-600 text-white hover:scale-105 active:scale-95 cursor-pointer'}"
          on:click={playerStore.togglePlay}
          title={!currentTrack && $queueStore.items.length === 0 ? 'Pilih lagu untuk mulai memutar' : 'Play/Pause (Spasi)'}
          aria-label={isPlaying ? 'Jeda pemutaran musik' : 'Mulai pemutaran musik'}
        >
          {#if isLoading && currentTrack}
            <div class="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
          {:else if isPlaying}
            <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
              <rect height="14" width="3.5" x="6" y="5"></rect>
              <rect height="14" width="3.5" x="14.5" y="5"></rect>
            </svg>
          {:else}
            <svg class="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
          {/if}
        </button>

        <!-- Next -->
        <button
          type="button"
          disabled={!currentTrack && $queueStore.items.length === 0}
          class="p-1.5 transition active:scale-90 {!currentTrack && $queueStore.items.length === 0 ? 'opacity-30 cursor-not-allowed pointer-events-none text-muted' : 'text-zinc-300 hover:text-white cursor-pointer'}"
          on:click={playerStore.playNext}
          title={!currentTrack && $queueStore.items.length === 0 ? '' : 'Lagu Selanjutnya (L)'}
          aria-label="Lagu selanjutnya"
        >
          <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
            <polygon points="5 4 15 12 5 20 5 4"></polygon>
            <line stroke="currentColor" stroke-width="2.5" x1="19" x2="19" y1="5" y2="19"></line>
          </svg>
        </button>

        <!-- Repeat Mode -->
        <button
          type="button"
          disabled={!currentTrack}
          class="p-1.5 transition relative active:scale-95 hidden sm:block {!currentTrack ? 'opacity-30 cursor-not-allowed pointer-events-none text-muted' : repeatMode !== 'off' ? 'text-crimson-400 cursor-pointer' : 'text-zinc-400 hover:text-white cursor-pointer'}"
          on:click={queueStore.cycleRepeat}
          title={!currentTrack ? 'Pilih lagu untuk mengulang' : repeatMode === 'one' ? 'Ulangi: Satu Lagu (1)' : repeatMode === 'all' ? 'Ulangi: Semua Lagu' : 'Ulangi: Mati'}
          aria-label={repeatMode === 'one' ? 'Ulangi satu lagu aktif' : repeatMode === 'all' ? 'Ulangi semua lagu aktif' : 'Ulangi lagu nonaktif'}
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <polyline points="17 1 21 5 17 9"></polyline>
            <path d="M3 11V9a4 4 0 0 1 4-4h14"></path>
            <polyline points="7 23 3 19 7 15"></polyline>
            <path d="M21 13v2a4 4 0 0 1-4 4H3"></path>
          </svg>
          {#if repeatMode === 'one' && currentTrack}
            <span class="absolute -top-0.5 -right-0.5 text-[11px] font-bold tabular-nums leading-none text-crimson-400">1</span>
          {/if}
        </button>
      </div>

      <!-- Dual time indicator & scrubber bar -->
      <div class="w-full flex items-center gap-2 text-xs tabular-nums {!currentTrack ? 'text-muted opacity-50 select-none' : 'text-muted'}">
        <span class="w-10 text-right shrink-0">
          {currentTrack ? formatTime(displayTime) : '00:00'}
        </span>
        
        <div
          class="relative flex-1 group py-1 flex items-center {!currentTrack ? 'pointer-events-none' : ''}"
          role="presentation"
          on:mousemove={handleSeekMouseMove}
          on:mouseleave={handleSeekMouseLeave}
        >
          {#if hoverSeekTime !== null && currentTrack && duration > 0}
            <div
              class="absolute bottom-full mb-1.5 -translate-x-1/2 px-2 py-0.5 rounded-md bg-surface-elevated border border-white/[0.1] text-xs tabular-nums font-medium text-white shadow-lg pointer-events-none z-30"
              style="left: {hoverSeekPercent}%"
            >
              {formatTime(hoverSeekTime)}
            </div>
          {/if}
          <div class="h-1 w-full bg-surface-highlight rounded-full overflow-hidden group-hover:h-1.5 transition-all relative">
            <!-- Buffer Bar -->
            <div
              class="absolute top-0 bottom-0 left-0 bg-white/25 rounded-full transition-[width] duration-150 ease-out pointer-events-none"
              style="width: {bufferedPercent}%"
            ></div>
            <!-- Played Progress Bar -->
            <div
              class="absolute top-0 bottom-0 left-0 h-full bg-crimson-500 group-hover:bg-crimson-400 rounded-full transition-colors pointer-events-none"
              style="width: {progressPercent}%"
            ></div>
          </div>
          <!-- Real seek input overlay -->
          <input
            type="range"
            class="absolute inset-0 w-full h-full opacity-0 {!currentTrack ? 'cursor-not-allowed' : 'cursor-pointer'}"
            min="0"
            max={duration || 100}
            step="0.05"
            value={displayTime}
            on:input={handleSeek}
            on:change={handleSeekCommit}
            disabled={!currentTrack || duration <= 0}
            aria-label="Penggeser waktu lagu"
          />
        </div>

        <span class="w-10 shrink-0">
          {currentTrack ? formatTime(duration) : '00:00'}
        </span>
      </div>
    </div>

    <!-- Sisi Kanan: Kontrol Volume, Equalizer, Sleep Timer, Now Playing & Mini Player -->
    <div class="flex items-center justify-end gap-1 shrink-0">
      <div
        class="flex items-center gap-2 group px-2 py-1.5 rounded-lg hover:bg-surface-elevated transition-colors"
        on:wheel|stopPropagation={handleVolumeWheel}
        title="Volume (Scroll / Panah Atas-Bawah)"
      >
        <!-- Mute / Unmute Button -->
        <button
          type="button"
          class="p-0.5 text-zinc-400 hover:text-white transition cursor-pointer"
          on:click={playerStore.toggleMute}
          title={isMuted || volume === 0 ? 'Bunyikan (M)' : 'Bisukan (M)'}
          aria-label={isMuted || volume === 0 ? 'Bunyikan volume suara' : 'Bisukan volume suara'}
        >
          {#if isMuted || volume === 0}
            <svg class="w-4 h-4 text-crimson-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
              <line x1="23" y1="9" x2="17" y2="15"></line>
              <line x1="17" y1="9" x2="23" y2="15"></line>
            </svg>
          {:else if volume < 0.5}
            <svg class="w-4 h-4 text-zinc-300 group-hover:text-white transition" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path>
            </svg>
          {:else}
            <svg class="w-4 h-4 text-zinc-300 group-hover:text-white transition" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon>
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"></path>
            </svg>
          {/if}
        </button>

        <!-- Slider Bar -->
        <div class="relative w-16 sm:w-20 md:w-24 py-1 flex items-center">
          <div class="h-1 w-full bg-surface-highlight rounded-full group-hover:h-1.5 transition-all relative overflow-hidden">
            <div
              class="h-full bg-crimson-500 group-hover:bg-crimson-400 rounded-full transition-colors"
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
            aria-label="Tingkat volume audio"
          />
        </div>

        <!-- Volume percentage text -->
        <span class="text-xs tabular-nums text-muted group-hover:text-zinc-200 w-9 text-right select-none">
          {volumePercent}%
        </span>
      </div>

      <!-- Equalizer Quick Button -->
      <button
        type="button"
        class="p-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center {$equalizerStore.isEnabled ? 'text-crimson-400 bg-crimson-500/15' : 'text-zinc-400 hover:text-white hover:bg-surface-elevated'}"
        on:click={toggleEqualizer}
        title="Equalizer Audio (EQ)"
        aria-label="Pengaturan equalizer audio"
      >
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="4" y1="21" x2="4" y2="14"></line>
          <line x1="4" y1="10" x2="4" y2="3"></line>
          <line x1="12" y1="21" x2="12" y2="12"></line>
          <line x1="12" y1="8" x2="12" y2="3"></line>
          <line x1="20" y1="21" x2="20" y2="16"></line>
          <line x1="20" y1="12" x2="20" y2="3"></line>
          <line x1="1" y1="14" x2="7" y2="14"></line>
          <line x1="9" y1="8" x2="15" y2="8"></line>
          <line x1="17" y1="16" x2="23" y2="16"></line>
        </svg>
      </button>

      <!-- Sleep Timer Quick Button -->
      <button
        type="button"
        class="p-2 rounded-lg transition-colors cursor-pointer flex items-center justify-center relative {$sleepTimerRemaining !== null ? 'text-crimson-400 bg-crimson-500/15' : 'text-zinc-400 hover:text-white hover:bg-surface-elevated'}"
        on:click={openSleepTimerModal}
        title={$sleepTimerRemaining !== null ? `Sleep Timer aktif: ${Math.ceil($sleepTimerRemaining / 60)} mnt tersisa` : 'Sleep Timer'}
        aria-label={$sleepTimerRemaining !== null ? `Waktu tidur aktif, ${Math.ceil($sleepTimerRemaining / 60)} menit tersisa` : 'Atur waktu tidur otomatis'}
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
        </svg>
      </button>

      <!-- Expand to Immersive Now Playing -->
      {#if currentTrack}
        <button
          type="button"
          class="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-surface-elevated transition-colors cursor-pointer hidden md:flex items-center justify-center"
          on:click={toggleNowPlaying}
          title="Buka Now Playing Layar Penuh"
          aria-label="Buka Now Playing layar penuh"
        >
          <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <polyline points="15 3 21 3 21 9"></polyline>
            <polyline points="9 21 3 21 3 15"></polyline>
            <line x1="21" y1="3" x2="14" y2="10"></line>
            <line x1="3" y1="21" x2="10" y2="14"></line>
          </svg>
        </button>
      {/if}

      <!-- Quick Switch to Mini Player -->
      <button
        type="button"
        class="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-surface-elevated transition-colors cursor-pointer hidden sm:flex items-center justify-center"
        on:click={enterMiniPlayer}
        title={$t('mini_player') || 'Mini Player'}
        aria-label="Buka mode mini player"
      >
        <svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          <rect x="13" y="13" width="6" height="6" rx="1" fill="currentColor"></rect>
        </svg>
      </button>
    </div>
</footer>
