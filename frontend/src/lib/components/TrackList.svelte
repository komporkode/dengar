<script lang="ts">
  import { createEventDispatcher, onDestroy } from 'svelte'
  import type { SearchResultItem } from '../types'
  import TrackItem from './TrackItem.svelte'
  import CoverDeck3D from './CoverDeck3D.svelte'
  import { playerStore } from '../stores/playerStore'
  import { queueStore } from '../stores/queueStore'
  import { t } from '../stores/i18nStore'

  export let title = 'Daftar Lagu'
  export let tracks: SearchResultItem[] = []
  export let isLoading = false
  export let hasMore = false
  export let isLoadingMore = false
  export let emptyMessage = 'Tidak ada lagu yang ditemukan.'
  export let isHistory = false
  export let isSearchContext = false
  export let showBanner = false
  export let bannerTag = ''
  export let bannerTitle = ''
  export let bannerSubtitle = ''
  export let flush = false
  export let onRemoveItem: ((track: SearchResultItem) => void) | null = null
  export let onClearAll: (() => void) | null = null

  const dispatch = createEventDispatcher<{
    loadMore: void
  }>()

  let observer: IntersectionObserver | null = null

  function setupObserver(node: HTMLElement) {
    if (observer) observer.disconnect()
    observer = new IntersectionObserver((entries) => {
      const first = entries[0]
      if (first.isIntersecting && hasMore && !isLoadingMore && !isLoading) {
        dispatch('loadMore')
      }
    }, { rootMargin: '300px' })
    observer.observe(node)
  }

  onDestroy(() => {
    if (observer) observer.disconnect()
  })

  function handleTriggerLoadMore() {
    if (hasMore && !isLoadingMore && !isLoading) {
      dispatch('loadMore')
    }
  }

  $: isCurrentListPlaying = tracks.length > 0 &&
    $playerStore.isPlaying &&
    tracks.some(t => t.id === $playerStore.currentTrack?.id)

  $: totalDurationFormatted = formatTotalDuration(tracks)

  function formatTotalDuration(items: SearchResultItem[]): string {
    if (!items || items.length === 0) return ''
    const totalSec = items.reduce((acc, item) => acc + (item.duration || 0), 0)
    if (totalSec <= 0) return ''
    const hrs = Math.floor(totalSec / 3600)
    const mins = Math.floor((totalSec % 3600) / 60)
    if (hrs > 0) {
      return `~${hrs} jam ${mins} mnt`
    }
    return `~${mins} mnt`
  }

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

  function handlePlayDeckTrack(e: CustomEvent<{ track: SearchResultItem; index: number }>) {
    const { track, index } = e.detail
    if ($playerStore.currentTrack?.id === track.id) {
      playerStore.togglePlay()
    } else {
      queueStore.setQueue(tracks, index)
      playerStore.playTrack(track)
    }
  }
</script>

<div class="w-full flex flex-col select-none">
  <!-- Matte Collection Header with Right 3D Fanned Cover Deck (Favorites & History) -->
  {#if showBanner || isHistory}
    <section class="relative overflow-hidden px-4 sm:px-8 py-6 border-b border-white/[0.06] bg-surface">
      <div class="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
        <div class="min-w-0 flex-1 space-y-3.5">
          <div class="space-y-1">
            <p class="text-xs font-semibold text-crimson-400">
              {bannerTag ? bannerTag : isHistory ? 'Riwayat Putar' : 'Koleksi Pribadi'}
            </p>
            <h1 class="text-2xl sm:text-3xl font-bold text-white tracking-tight truncate">
              {bannerTitle || title}
            </h1>
            <p class="text-sm text-zinc-400 tabular-nums">
              {#if tracks.length > 0}
                {tracks.length} {$t('items_count')}{totalDurationFormatted ? ` • ${totalDurationFormatted}` : ''}
              {:else}
                {bannerSubtitle || emptyMessage}
              {/if}
            </p>
          </div>

          {#if tracks.length > 0}
            <div class="flex items-center gap-2.5 flex-wrap">
              <button
                type="button"
                class="h-10 px-5 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors active:scale-95 cursor-pointer"
                on:click={handlePlayAll}
                title={isCurrentListPlaying ? $t('pause_all') : $t('play_all')}
                aria-label={isCurrentListPlaying ? $t('pause_all') : $t('play_all')}
              >
                {#if isCurrentListPlaying}
                  <svg class="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
                    <rect height="14" width="3.5" x="6" y="5"></rect>
                    <rect height="14" width="3.5" x="14.5" y="5"></rect>
                  </svg>
                  <span>{$t('pause_all')}</span>
                {:else}
                  <svg class="w-4 h-4 fill-current shrink-0 ml-0.5" viewBox="0 0 24 24">
                    <polygon points="5 3 19 12 5 21 5 3"></polygon>
                  </svg>
                  <span>{$t('play_all')}</span>
                {/if}
              </button>

              <button
                type="button"
                class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0"
                on:click={handleShuffleAll}
                title={$t('shuffle')}
                aria-label={$t('shuffle')}
              >
                <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <polyline points="16 3 21 3 21 8"></polyline>
                  <line x1="4" y1="20" x2="21" y2="3"></line>
                  <polyline points="21 16 21 21 16 21"></polyline>
                  <line x1="15" y1="15" x2="21" y2="21"></line>
                  <line x1="4" y1="4" x2="9" y2="9"></line>
                </svg>
              </button>

              {#if isHistory && onClearAll}
                <button
                  type="button"
                  class="h-10 px-4 rounded-full bg-surface-elevated hover:bg-crimson-500/20 text-zinc-300 hover:text-crimson-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  on:click={onClearAll}
                  title={$t('clear_history')}
                  aria-label={$t('clear_history')}
                >
                  <svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                  </svg>
                  <span>{$t('clear_history')}</span>
                </button>
              {/if}
            </div>
          {/if}
        </div>

        <CoverDeck3D
          {tracks}
          emptyKind={isHistory ? 'history' : 'favorites'}
          on:playTrack={handlePlayDeckTrack}
        />
      </div>
    </section>
  {:else}
    <!-- Search & Section Header -->
    <section class="{flush ? 'px-0 pt-2 pb-3' : 'px-4 sm:px-8 pt-5 pb-3'}">
      <div class="flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-4">
        <div>
          <h1 class="text-xl sm:text-2xl font-bold text-white tracking-tight">
            {title}
          </h1>
          {#if !isLoading && tracks.length > 0}
            <p class="text-xs text-muted tabular-nums mt-1">
              {tracks.length} {$t('items_count')}{totalDurationFormatted ? ` • ${totalDurationFormatted}` : ''}
            </p>
          {/if}
        </div>

        <!-- Play All & Shuffle Controls -->
        {#if !isLoading && tracks.length > 0}
          <div class="flex items-center gap-2 shrink-0">
            <button
              type="button"
              class="h-9 px-4 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              on:click={handlePlayAll}
              title={isCurrentListPlaying ? $t('pause_all') : $t('play_all')}
              aria-label={isCurrentListPlaying ? $t('pause_all') : $t('play_all')}
            >
              {#if isCurrentListPlaying}
                <svg class="w-3.5 h-3.5 fill-current shrink-0" viewBox="0 0 24 24">
                  <rect height="14" width="3.5" x="6" y="5"></rect>
                  <rect height="14" width="3.5" x="14.5" y="5"></rect>
                </svg>
                <span class="whitespace-nowrap">{$t('pause_all')}</span>
              {:else}
                <svg class="w-3.5 h-3.5 fill-current shrink-0 ml-0.5" viewBox="0 0 24 24">
                  <polygon points="5 3 19 12 5 21 5 3"></polygon>
                </svg>
                <span class="whitespace-nowrap">{$t('play_all')}</span>
              {/if}
            </button>

            <button
              type="button"
              class="h-9 px-4 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              on:click={handleShuffleAll}
              title={$t('shuffle')}
              aria-label={$t('shuffle')}
            >
              <svg class="w-3.5 h-3.5 text-zinc-300 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <polyline points="16 3 21 3 21 8"></polyline>
                <line x1="4" y1="20" x2="21" y2="3"></line>
                <polyline points="21 16 21 21 16 21"></polyline>
                <line x1="15" y1="15" x2="21" y2="21"></line>
                <line x1="4" y1="4" x2="9" y2="9"></line>
              </svg>
              <span class="whitespace-nowrap">{$t('shuffle')}</span>
            </button>
          </div>
        {/if}
      </div>
    </section>
  {/if}

  <!-- Track Table Section -->
  <section class="{flush ? 'px-0 mt-2' : 'px-3 sm:px-6 mt-2'}">
    <!-- Table Column Headers -->
    <div class="flex items-center gap-2.5 sm:gap-3.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-muted border-b border-white/[0.06]">
      <div class="w-8 sm:w-9 shrink-0 text-center">#</div>
      <div class="flex-1 min-w-0">{$t('title_and_artist')}</div>
      <div class="hidden lg:block w-44 xl:w-56 shrink-0 pr-3">{$t('channel_or_artist')}</div>
      <div class="w-24 sm:w-28 shrink-0 text-right pr-1">{$t('quality_and_duration')}</div>
      <div class="w-16 sm:w-20 shrink-0 text-right pr-1">{$t('actions')}</div>
    </div>

    <!-- Track List Items Container -->
    {#if isLoading}
      <div class="divide-y divide-white/[0.04] mt-2 font-medium">
        {#each Array(6) as _}
          <div class="flex items-center gap-2.5 sm:gap-3.5 px-2.5 sm:px-3 py-3">
            <div class="w-8 sm:w-9 shrink-0 flex justify-center">
              <div class="w-4 h-4 rounded bg-surface-elevated animate-pulse"></div>
            </div>
            <div class="flex-1 min-w-0 flex items-center gap-2.5 sm:gap-3">
              <div class="w-10 h-10 sm:w-11 sm:h-11 rounded-md bg-surface-elevated animate-pulse shrink-0"></div>
              <div class="flex-1 space-y-1.5">
                <div class="w-3/4 h-3.5 rounded bg-surface-elevated animate-pulse"></div>
                <div class="w-1/2 h-3 rounded bg-surface-elevated animate-pulse"></div>
              </div>
            </div>
            <div class="hidden lg:block w-44 xl:w-56 shrink-0 pr-3">
              <div class="w-2/3 h-3 rounded bg-surface-elevated animate-pulse"></div>
            </div>
            <div class="w-24 sm:w-28 shrink-0 flex justify-end">
              <div class="w-14 h-3 rounded bg-surface-elevated animate-pulse"></div>
            </div>
            <div class="w-16 sm:w-20 shrink-0 flex justify-end">
              <div class="w-8 h-3 rounded bg-surface-elevated animate-pulse"></div>
            </div>
          </div>
        {/each}
      </div>
    {:else if tracks.length === 0}
      <div class="flex flex-col items-center justify-center py-20 text-center gap-3">
        <div class="w-12 h-12 rounded-xl bg-surface-elevated flex items-center justify-center text-muted">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10"></circle>
            <line x1="8" y1="12" x2="16" y2="12"></line>
          </svg>
        </div>
        <p class="text-sm font-medium text-zinc-200">{emptyMessage}</p>
        <span class="text-xs text-muted">{$t('empty_search_tip')}</span>
      </div>
    {:else}
      <div class="divide-y divide-white/[0.04] mt-1 font-medium">
        {#each tracks as track, i (track.id + '-' + i)}
          <TrackItem
            {track}
            index={i}
            tracksContext={tracks}
            {isSearchContext}
            onRemove={onRemoveItem ? () => onRemoveItem(track) : null}
            removeTitle={isHistory ? $t('remove_from_history') : ''}
          />
        {/each}
      </div>

      <!-- Infinite Scroll & Load More Section -->
      {#if hasMore}
        <div
          use:setupObserver
          class="pt-6 pb-6 flex flex-col items-center justify-center gap-2"
        >
          {#if isLoadingMore}
            <div class="flex items-center gap-2.5 px-4 py-2 rounded-full bg-surface-elevated text-xs text-zinc-300">
              <div class="w-3.5 h-3.5 border-2 border-white/20 border-t-crimson-500 rounded-full animate-spin"></div>
              <span>{$t('loading_more')}</span>
            </div>
          {:else}
            <button
              type="button"
              class="px-5 py-2 rounded-full bg-surface-elevated hover:bg-surface-highlight text-xs font-semibold text-zinc-200 hover:text-white transition-colors cursor-pointer flex items-center gap-2"
              on:click={handleTriggerLoadMore}
            >
              <svg class="w-3.5 h-3.5 text-crimson-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                <polyline points="6 9 12 15 18 9"></polyline>
              </svg>
              <span>{$t('load_more')}</span>
            </button>
          {/if}
        </div>
      {/if}
    {/if}
  </section>
</div>
