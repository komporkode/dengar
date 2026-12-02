<script lang="ts">
  import { onMount } from 'svelte'
  import type { SearchResultItem } from '../types'
  import { GetHomeData, RefreshHomeData } from '../../../wailsjs/go/main/App'
  import { playerStore } from '../stores/playerStore'
  import { queueStore } from '../stores/queueStore'
  import { openAddToPlaylistModal } from '../stores/playlistStore'
  import { t } from '../stores/i18nStore'
  import { handleCoverError } from '../stores/offlineStore'
  import HeroBanner from './HeroBanner.svelte'

  let topPlayed: SearchResultItem[] = []
  let recommended: SearchResultItem[] = []
  let isLoading = true
  let isRefreshing = false
  let loadError: string | null = null

  $: trending = recommended[0] || topPlayed[0]

  onMount(async () => {
    await loadHomeData()
  })

  export async function reload() {
    await loadHomeData()
  }

  async function loadHomeData() {
    isLoading = true
    loadError = null
    try {
      const data = await GetHomeData()
      topPlayed = data?.topPlayed || []
      recommended = data?.recommended || []
    } catch (e: any) {
      console.warn('Failed to load home data:', e)
      loadError = e?.message || 'Gagal memuat rekomendasi'
    } finally {
      isLoading = false
    }
  }

  async function handleRefreshRecommendations() {
    if (isRefreshing) return
    isRefreshing = true
    try {
      const data = await RefreshHomeData()
      topPlayed = data?.topPlayed || []
      recommended = data?.recommended || []
    } catch (e) {
      console.warn('Failed to refresh recommendations:', e)
    } finally {
      isRefreshing = false
    }
  }

  function handlePlayTrack(track: SearchResultItem, context: SearchResultItem[]) {
    queueStore.setQueue(context, context.findIndex(t => t.id === track.id))
    playerStore.playTrack(track)
  }
</script>

{#if isLoading}
  <div class="px-4 sm:px-8 pt-6 pb-2 space-y-6 select-none animate-pulse">
    <!-- Featured Strip Skeleton -->
    <div class="rounded-xl bg-surface-elevated border border-white/[0.06] p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center gap-5">
      <div class="w-24 h-24 sm:w-32 sm:h-32 rounded-lg bg-surface-highlight shrink-0"></div>
      <div class="flex-1 space-y-3 max-w-md">
        <div class="h-3 w-28 bg-surface-highlight rounded"></div>
        <div class="h-7 w-72 max-w-full bg-surface-highlight rounded"></div>
        <div class="h-4 w-48 max-w-full bg-surface-highlight rounded"></div>
        <div class="flex items-center gap-2.5 pt-1">
          <div class="h-10 w-32 bg-surface-highlight rounded-full"></div>
          <div class="h-10 w-10 bg-surface-highlight rounded-full"></div>
        </div>
      </div>
    </div>

    <!-- Quick Access Tiles Skeleton -->
    <div class="space-y-3">
      <div class="h-4 w-36 bg-surface-elevated rounded"></div>
      <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {#each Array(4) as _}
          <div class="h-16 bg-surface-elevated rounded-md p-2 flex items-center gap-3">
            <div class="w-12 h-12 rounded-md bg-surface-highlight shrink-0"></div>
            <div class="flex-1 space-y-2">
              <div class="h-3.5 w-3/4 bg-surface-highlight rounded"></div>
              <div class="h-3 w-1/2 bg-surface-highlight rounded"></div>
            </div>
          </div>
        {/each}
      </div>
    </div>
  </div>
{:else if topPlayed.length > 0 || recommended.length > 0}
  <div class="px-4 sm:px-8 pt-6 pb-2 space-y-7 select-none">
    <!-- Featured Editorial Strip -->
    {#if trending}
      <HeroBanner
        tag="Pilihan Minggu Ini"
        title={trending.title}
        subtitle={trending.uploaderName}
        imageUrl={trending.thumbnailUrl || ''}
        trackId={trending.id}
        playLabel={$playerStore.isPlaying && $playerStore.currentTrack?.id === trending.id ? $t('pause_all') : 'Putar Sekarang'}
        isPlaying={$playerStore.isPlaying && $playerStore.currentTrack?.id === trending.id}
        showPlay={true}
        showShuffle={recommended.length > 0}
        on:play={() => handlePlayTrack(trending, recommended.length > 0 ? recommended : topPlayed)}
        on:shuffle={() => {
          const pool = recommended.length > 0 ? recommended : topPlayed
          queueStore.enableShuffle()
          queueStore.setQueue(pool, 0)
          const cur = queueStore.getCurrent()
          if (cur) playerStore.playTrack(cur)
        }}
      >
        <button
          type="button"
          class="w-10 h-10 rounded-full bg-surface-highlight hover:bg-white/15 text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer disabled:opacity-50 shrink-0"
          on:click={handleRefreshRecommendations}
          disabled={isRefreshing}
          title={$t('offline_refresh')}
          aria-label={$t('offline_refresh')}
        >
          <svg
            class="w-4 h-4 {isRefreshing ? 'animate-spin text-crimson-400' : 'text-zinc-200'} shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
          </svg>
        </button>
      </HeroBanner>
    {/if}

    <!-- Section 1: Sering Kamu Putar (Spotify-style compact solid tiles) -->
    {#if topPlayed.length > 0}
      <div>
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">
            {$t('home_top_played')}
          </h2>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 sm:gap-3">
          {#each topPlayed.slice(0, 8) as track (track.id)}
            {@const isCurrent = $playerStore.currentTrack?.id === track.id}
            {@const isPlaying = isCurrent && $playerStore.isPlaying}
            <div
              class="group relative flex items-center gap-3 p-1.5 pr-2 rounded-md transition-colors overflow-hidden {isCurrent ? 'bg-surface-highlight' : 'bg-surface-elevated hover:bg-surface-highlight'}"
            >
              <button
                type="button"
                class="absolute inset-0 z-0 rounded-md cursor-pointer bg-transparent border-0"
                on:click={() => handlePlayTrack(track, topPlayed)}
                aria-label="Putar {track.title}"
              ></button>

              <div class="relative z-10 pointer-events-none w-12 h-12 shrink-0 rounded-md overflow-hidden bg-surface-highlight">
                {#if track.thumbnailUrl}
                  <img
                    src={track.thumbnailUrl}
                    alt={track.title}
                    width="48"
                    height="48"
                    class="w-full h-full object-cover"
                    loading="lazy"
                    on:error={(e) => handleCoverError(e, track.id)}
                  />
                {:else}
                  <div class="w-full h-full flex items-center justify-center text-muted">
                    <svg class="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
                  </div>
                {/if}

                <div class="absolute inset-0 bg-black/45 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <div class="w-6 h-6 rounded-full bg-crimson-500 text-white flex items-center justify-center">
                    {#if isPlaying}
                      <svg class="w-3 h-3 fill-current" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                    {:else}
                      <svg class="w-3 h-3 fill-current ml-0.5" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                    {/if}
                  </div>
                </div>
              </div>

              <div class="min-w-0 flex-1 pointer-events-none relative z-10">
                <p class="text-xs sm:text-[13px] font-semibold truncate {isCurrent ? 'text-crimson-400' : 'text-zinc-100'}">
                  {track.title}
                </p>
                <p class="text-xs text-zinc-400 truncate mt-0.5">
                  {track.uploaderName}
                </p>
              </div>

              <!-- Quick Add to Playlist Button -->
              <button
                type="button"
                class="relative z-10 shrink-0 p-1.5 text-zinc-400 hover:text-white opacity-0 group-hover:opacity-100 transition rounded-md hover:bg-white/10 cursor-pointer"
                on:click|stopPropagation={() => openAddToPlaylistModal(track)}
                title={$t('add_to_playlist')}
                aria-label={$t('add_to_playlist')}
              >
                <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <circle cx="12" cy="12" r="1.5"></circle>
                  <circle cx="12" cy="5" r="1.5"></circle>
                  <circle cx="12" cy="19" r="1.5"></circle>
                </svg>
              </button>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Section 2: Rekomendasi Untuk Kamu (Borderless Editorial Album Shelf) -->
    {#if recommended.length > 0}
      <div>
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">
            {$t('home_recommended')}
          </h2>

          <button
            type="button"
            class="text-xs text-zinc-400 hover:text-white px-2.5 py-1 rounded-md hover:bg-surface-elevated transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            on:click={handleRefreshRecommendations}
            disabled={isRefreshing}
            title="Segarkan Rekomendasi"
            aria-label="Segarkan Rekomendasi"
          >
            <svg class="w-3.5 h-3.5 {isRefreshing ? 'animate-spin text-crimson-400' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M23 4v6h-6"></path>
              <path d="M1 20v-6h6"></path>
              <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
            </svg>
            <span>{isRefreshing ? 'Memuat...' : 'Segarkan'}</span>
          </button>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2 sm:gap-3">
          {#each recommended.slice(0, 6) as track (track.id)}
            {@const isCurrent = $playerStore.currentTrack?.id === track.id}
            {@const isPlaying = isCurrent && $playerStore.isPlaying}
            <div
              class="group relative flex flex-col p-2 rounded-lg transition-colors {isCurrent ? 'bg-surface-highlight' : 'hover:bg-surface-elevated'}"
            >
              <button
                type="button"
                class="absolute inset-0 z-0 rounded-lg cursor-pointer bg-transparent border-0"
                on:click={() => handlePlayTrack(track, recommended)}
                aria-label="Putar {track.title}"
              ></button>

              <div class="relative z-10 w-full aspect-square rounded-md overflow-hidden bg-surface-highlight mb-2.5 pointer-events-none">
                {#if track.thumbnailUrl}
                  <img
                    src={track.thumbnailUrl}
                    alt={track.title}
                    class="w-full h-full object-cover"
                    loading="lazy"
                    on:error={(e) => handleCoverError(e, track.id)}
                  />
                {:else}
                  <div class="w-full h-full flex items-center justify-center text-muted">
                    <svg class="w-6 h-6" fill="currentColor" viewBox="0 0 24 24"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
                  </div>
                {/if}

                <!-- Hover Play Button -->
                <button
                  type="button"
                  class="pointer-events-auto absolute z-20 bottom-2 right-2 w-9 h-9 rounded-full bg-crimson-500 hover:bg-crimson-600 text-white flex items-center justify-center shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all duration-150 cursor-pointer hover:scale-105"
                  on:click|stopPropagation={() => handlePlayTrack(track, recommended)}
                  aria-label={isPlaying ? 'Jeda' : 'Putar'}
                >
                  {#if isPlaying}
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                  {:else}
                    <svg class="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                  {/if}
                </button>
              </div>

              <div class="flex items-start justify-between gap-1 relative z-10 pointer-events-none">
                <div class="min-w-0 flex-1">
                  <p class="text-[13px] font-semibold truncate {isCurrent ? 'text-crimson-400' : 'text-zinc-100'}">
                    {track.title}
                  </p>
                  <p class="text-xs text-zinc-400 truncate mt-0.5">
                    {track.uploaderName}
                  </p>
                </div>
                <button
                  type="button"
                  class="pointer-events-auto shrink-0 p-1 text-zinc-400 hover:text-white opacity-0 group-hover:opacity-100 transition rounded-md hover:bg-white/10 cursor-pointer"
                  on:click|stopPropagation={() => openAddToPlaylistModal(track)}
                  title={$t('add_to_playlist')}
                  aria-label={$t('add_to_playlist')}
                >
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <circle cx="12" cy="12" r="1.5"></circle>
                    <circle cx="12" cy="5" r="1.5"></circle>
                    <circle cx="12" cy="19" r="1.5"></circle>
                  </svg>
                </button>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}
  </div>
{:else if loadError}
  <!-- Home Section Error Card with Retry Button -->
  <div class="px-4 sm:px-8 pt-6 pb-2 select-none">
    <div class="rounded-xl border border-white/[0.08] bg-surface-elevated p-8 text-center flex flex-col items-center justify-center space-y-4">
      <div class="w-12 h-12 rounded-full bg-crimson-500/15 text-crimson-400 flex items-center justify-center">
        <svg class="w-6 h-6" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
      </div>
      <div class="space-y-1">
        <h3 class="text-base font-bold text-white">{$t('instance_connect_error')}</h3>
        <p class="text-xs text-zinc-400 max-w-md">{$t('instance_connect_error_desc')}</p>
      </div>
      <button
        type="button"
        class="h-10 px-5 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer"
        on:click={loadHomeData}
        aria-label={$t('retry_action')}
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
          <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
        </svg>
        <span>{$t('retry_action')}</span>
      </button>
    </div>
  </div>
{/if}
