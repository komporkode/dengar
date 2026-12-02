<script lang="ts">
  import { onMount } from 'svelte'
  import type { SearchResultItem } from '../types'
  import { GetAudioCacheStats } from '../../../wailsjs/go/main/App'
  import TrackItem from './TrackItem.svelte'
  import { playerStore } from '../stores/playerStore'
  import { queueStore } from '../stores/queueStore'
  import { showToast } from '../stores/settingsStore'
  import { t } from '../stores/i18nStore'
  import { offlineStore } from '../stores/offlineStore'

  let isLoading = true
  let totalBytes = 0
  $: tracks = $offlineStore.tracks

  onMount(() => {
    loadOfflineTracks()
  })

  async function loadOfflineTracks() {
    isLoading = true
    try {
      const [, stats] = await Promise.all([
        offlineStore.load(),
        GetAudioCacheStats(),
      ])
      if (stats) {
        totalBytes = stats.totalBytes
      }
    } catch (e) {
      console.error('Failed to load offline tracks:', e)
    } finally {
      isLoading = false
    }
  }

  function formatBytes(bytes: number): string {
    if (bytes <= 0) return '0 MB'
    const mb = bytes / (1024 * 1024)
    if (mb >= 1024) {
      return `${(mb / 1024).toFixed(1)} GB`
    }
    return `${mb.toFixed(1)} MB`
  }

  function formatTotalDuration(items: SearchResultItem[]): string {
    if (!items || items.length === 0) return ''
    const totalSec = items.reduce((acc, item) => acc + (item.duration || 0), 0)
    if (totalSec <= 0) return ''
    const hrs = Math.floor(totalSec / 3600)
    const mins = Math.floor((totalSec % 3600) / 60)
    if (hrs > 0) return `~${hrs}h ${mins}m`
    return `~${mins}m`
  }

  $: isCurrentListPlaying = tracks.length > 0 &&
    $playerStore.isPlaying &&
    tracks.some(t => t.id === $playerStore.currentTrack?.id)

  function handlePlayAll() {
    if (tracks.length === 0) return
    if (isCurrentListPlaying) {
      playerStore.togglePlay()
    } else {
      queueStore.setQueue(tracks, 0)
      playerStore.playTrack(tracks[0])
    }
  }

  function handleShuffleAll() {
    if (tracks.length === 0) return
    queueStore.enableShuffle()
    queueStore.setQueue(tracks, 0)
    const current = queueStore.getCurrent()
    if (current) {
      playerStore.playTrack(current)
    }
  }

  async function handleRemoveTrack(track: SearchResultItem) {
    try {
      const removed = await offlineStore.removeTrack(track.id)
      if (!removed) {
        showToast($t('offline_delete_fail'))
        return
      }
      showToast(`"${track.title}" ${$t('offline_delete_toast')}`)
      const stats = await GetAudioCacheStats()
      if (stats) {
        totalBytes = stats.totalBytes
      }
    } catch (e) {
      showToast($t('offline_delete_fail'))
    }
  }
</script>

<div class="w-full flex flex-col select-none">
  <!-- Compact Offline Library Header -->
  <section class="px-4 sm:px-8 pt-6 pb-5 border-b border-white/[0.06] bg-surface flex flex-col sm:flex-row sm:items-end justify-between gap-4">
    <div class="space-y-1">
      <p class="text-xs font-medium text-zinc-400">{$t('offline_local_storage')}</p>
      <h1 class="text-2xl sm:text-3xl font-bold text-white tracking-tight">
        {$t('offline_heading')}
      </h1>
      <p class="text-sm text-zinc-400 tabular-nums">
        {tracks.length} {$t('offline_songs_count')} • {formatBytes(totalBytes)} {$t('offline_used')}{formatTotalDuration(tracks) ? ` • ${formatTotalDuration(tracks)}` : ''}
      </p>
    </div>

    <div class="flex items-center gap-2.5 flex-wrap shrink-0">
      {#if tracks.length > 0}
        <button
          type="button"
          class="h-10 px-5 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors active:scale-95 cursor-pointer"
          on:click={handlePlayAll}
        >
          {#if isCurrentListPlaying}
            <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
              <rect height="14" width="3.5" x="6" y="5"></rect>
              <rect height="14" width="3.5" x="14.5" y="5"></rect>
            </svg>
            <span>{$t('offline_pause')}</span>
          {:else}
            <svg class="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
            <span>{$t('offline_play_all')}</span>
          {/if}
        </button>

        <button
          type="button"
          class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
          on:click={handleShuffleAll}
          title={$t('offline_shuffle')}
          aria-label={$t('offline_shuffle')}
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <polyline points="16 3 21 3 21 8"></polyline>
            <line x1="4" y1="20" x2="21" y2="3"></line>
            <polyline points="21 16 21 21 16 21"></polyline>
            <line x1="15" y1="15" x2="21" y2="21"></line>
            <line x1="4" y1="4" x2="9" y2="9"></line>
          </svg>
        </button>
      {/if}

      <button
        type="button"
        class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer disabled:opacity-50"
        on:click={loadOfflineTracks}
        disabled={isLoading}
        title={$t('offline_refresh')}
        aria-label={$t('offline_refresh')}
      >
        <svg
          class="w-4 h-4 {isLoading ? 'animate-spin text-crimson-400' : 'text-zinc-200'}"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
        </svg>
      </button>
    </div>
  </section>

  <!-- Track List Body -->
  <section class="px-3 sm:px-6 py-4">
    {#if isLoading}
      <div class="flex items-center justify-center py-20">
        <span class="w-8 h-8 border-2 border-white/20 border-t-crimson-500 rounded-full animate-spin"></span>
      </div>
    {:else if tracks.length === 0}
      <div class="flex flex-col items-center justify-center py-20 text-center max-w-md mx-auto">
        <div class="w-14 h-14 rounded-xl bg-surface-elevated flex items-center justify-center text-muted mb-4">
          <svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
        </div>
        <h3 class="text-base font-bold text-white mb-1">{$t('offline_empty_title')}</h3>
        <p class="text-xs text-zinc-400 leading-relaxed mb-4">
          {$t('offline_empty_desc')}
        </p>
      </div>
    {:else}
      <!-- Header Bar -->
      <div class="flex items-center gap-2.5 sm:gap-3.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-muted border-b border-white/[0.06] mb-1">
        <div class="w-8 sm:w-9 shrink-0 text-center">#</div>
        <div class="flex-1 min-w-0">{$t('title_and_artist')}</div>
        <div class="hidden lg:block w-44 xl:w-56 shrink-0 pr-3">{$t('channel_or_artist')}</div>
        <div class="w-24 sm:w-28 shrink-0 text-right pr-1">{$t('quality_and_duration')}</div>
        <div class="w-16 sm:w-20 shrink-0 text-right pr-1">{$t('actions')}</div>
      </div>

      <div class="space-y-1">
        {#each tracks as track, index (track.id)}
          <TrackItem
            {track}
            {index}
            tracksContext={tracks}
            isOffline={true}
            onRemove={() => handleRemoveTrack(track)}
            removeTitle={$t('offline_delete_title')}
          />
        {/each}
      </div>
    {/if}
  </section>
</div>
