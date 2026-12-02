<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import type { SearchResultItem } from "../types";
  import { Search, SearchMore } from "../../../wailsjs/go/main/App";
  import { playerStore } from "../stores/playerStore";
  import { queueStore } from "../stores/queueStore";
  import { handleCoverError } from "../stores/offlineStore";
  import TrackList from "./TrackList.svelte";

  export let artistName = "";

  const dispatch = createEventDispatcher<{
    back: void;
  }>();

  let tracks: SearchResultItem[] = [];
  let continuationToken = "";
  let isLoading = false;
  let isLoadingMore = false;
  let errorMsg: string | null = null;
  let requestId = 0;
  let loadedArtist = "";

  $: if (artistName && artistName !== loadedArtist) {
    loadedArtist = artistName;
    loadArtistTracks(artistName);
  }

  async function loadArtistTracks(name: string) {
    const reqId = ++requestId;
    isLoading = true;
    errorMsg = null;
    tracks = [];
    continuationToken = "";
    try {
      const res = await Search(name, "music_songs");
      if (reqId !== requestId) return;
      tracks = res?.items || [];
      continuationToken = res?.continuationToken || "";
    } catch (e: any) {
      if (reqId !== requestId) return;
      errorMsg = e?.message || "Gagal memuat diskografi artis";
    } finally {
      if (reqId === requestId) {
        isLoading = false;
      }
    }
  }

  async function handleLoadMore() {
    if (!continuationToken || isLoadingMore || isLoading) return;
    const reqId = requestId;
    isLoadingMore = true;
    try {
      const res = await SearchMore(continuationToken);
      if (reqId !== requestId) return;
      if (res && res.items && res.items.length > 0) {
        const existingIds = new Set(tracks.map((t) => t.id));
        const fresh = res.items.filter((t) => !existingIds.has(t.id));
        tracks = [...tracks, ...fresh];
      }
      continuationToken = res?.continuationToken || "";
    } catch (e) {
      console.warn("Artist loadMore failed:", e);
    } finally {
      isLoadingMore = false;
    }
  }

  $: lowerArtist = artistName.toLowerCase();
  $: topTracks = tracks
    .filter(
      (t) =>
        (t.uploaderName && t.uploaderName.toLowerCase().includes(lowerArtist)) ||
        t.title.toLowerCase().includes(lowerArtist),
    )
    .slice(0, 5);
  $: featuredList = topTracks.length > 0 ? topTracks : tracks.slice(0, 5);
  $: heroImage = featuredList[0]?.thumbnailUrl || tracks[0]?.thumbnailUrl || "";
  $: isArtistPlaying =
    tracks.length > 0 &&
    $playerStore.isPlaying &&
    tracks.some((t) => t.id === $playerStore.currentTrack?.id);

  function formatTotalDuration(items: SearchResultItem[]): string {
    const totalSec = items.reduce((acc, it) => acc + (it.duration || 0), 0);
    if (totalSec <= 0) return "";
    const mins = Math.floor(totalSec / 60);
    const hrs = Math.floor(mins / 60);
    if (hrs > 0) return `~${hrs} jam ${mins % 60} mnt`;
    return `~${mins} mnt`;
  }

  function handlePlayAll() {
    if (tracks.length === 0) return;
    if (isArtistPlaying) {
      playerStore.togglePlay();
    } else {
      queueStore.setQueue(tracks, 0);
      playerStore.playTrack(tracks[0]);
    }
  }

  function handleShuffleAll() {
    if (tracks.length === 0) return;
    queueStore.enableShuffle();
    queueStore.setQueue(tracks, 0);
    const cur = queueStore.getCurrent();
    if (cur) playerStore.playTrack(cur);
  }
</script>

<div class="w-full flex flex-col select-none">
  <!-- Clean Artist Profile Header -->
  <div class="px-4 sm:px-8 pt-5 pb-6 border-b border-white/[0.06] bg-surface space-y-5">
    <div class="flex items-center justify-between">
      <button
        type="button"
        class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-elevated hover:bg-surface-highlight text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
        on:click={() => dispatch("back")}
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
          <polyline points="15 18 9 12 15 6"></polyline>
        </svg>
        <span>Kembali</span>
      </button>
    </div>

    <div class="flex flex-col sm:flex-row items-start sm:items-center gap-5 sm:gap-6">
      <!-- Circular Artist Portrait -->
      <div class="w-28 h-28 sm:w-32 sm:h-32 rounded-full overflow-hidden bg-surface-highlight shrink-0 flex items-center justify-center">
        {#if heroImage}
          <img
            src={heroImage}
            alt={artistName}
            width="128"
            height="128"
            fetchpriority="high"
            class="w-full h-full object-cover"
          />
        {:else}
          <svg class="w-12 h-12 text-muted" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
            <circle cx="12" cy="7" r="4"></circle>
          </svg>
        {/if}
      </div>

      <div class="min-w-0 flex-1 space-y-3">
        <div class="space-y-1">
          <p class="text-xs font-medium text-zinc-400">Artis</p>
          <h1 class="text-2xl sm:text-4xl font-bold text-white tracking-tight truncate">
            {artistName}
          </h1>
          <p class="text-sm text-zinc-400 tabular-nums">
            {isLoading
              ? "Memuat katalog lagu..."
              : `${tracks.length} lagu${formatTotalDuration(tracks) ? ` • ${formatTotalDuration(tracks)}` : ""}`}
          </p>
        </div>

        <div class="flex items-center gap-2.5 flex-wrap">
          {#if tracks.length > 0}
            <button
              type="button"
              class="h-10 px-5 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors active:scale-95 cursor-pointer"
              on:click={handlePlayAll}
            >
              {#if isArtistPlaying}
                <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <rect height="14" width="3.5" x="6" y="5"></rect>
                  <rect height="14" width="3.5" x="14.5" y="5"></rect>
                </svg>
                <span>Jeda</span>
              {:else}
                <svg class="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24">
                  <polygon points="5 3 19 12 5 21 5 3"></polygon>
                </svg>
                <span>Putar Semua</span>
              {/if}
            </button>

            <button
              type="button"
              class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer"
              on:click={handleShuffleAll}
              title="Putar Acak"
              aria-label="Putar Acak"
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
            on:click={() => loadArtistTracks(artistName)}
            disabled={isLoading}
            title="Muat ulang lagu artis"
            aria-label="Muat ulang lagu artis"
          >
            <svg class="w-4 h-4 {isLoading ? 'animate-spin text-crimson-400' : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  </div>

  {#if errorMsg}
    <div class="mx-4 sm:mx-8 mt-4 px-4 py-3 rounded-xl bg-surface-elevated border border-crimson-500/35 text-xs text-crimson-300 flex items-center justify-between gap-3">
      <span>{errorMsg}</span>
      <button
        type="button"
        class="px-3 py-1.5 rounded-lg bg-crimson-600 hover:bg-crimson-500 text-white font-semibold cursor-pointer"
        on:click={() => loadArtistTracks(artistName)}
      >
        Coba Lagi
      </button>
    </div>
  {/if}

  {#if !isLoading && featuredList.length > 0}
    <section class="px-4 sm:px-8 pt-6 pb-2 space-y-3">
      <h2 class="text-base sm:text-lg font-bold text-white tracking-tight">Lagu Populer</h2>
      <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2 sm:gap-3">
        {#each featuredList as track, idx (track.id)}
          {@const isCur = $playerStore.currentTrack?.id === track.id}
          <button
            type="button"
            class="group flex flex-col p-2 rounded-lg transition-colors cursor-pointer text-left border-0 {isCur ? 'bg-surface-highlight' : 'hover:bg-surface-elevated bg-transparent'}"
            on:click={() => {
              queueStore.setQueue(featuredList, idx);
              playerStore.playTrack(track);
            }}
          >
            <div class="relative w-full aspect-square rounded-md overflow-hidden bg-surface-highlight mb-2">
              {#if track.thumbnailUrl}
                <img
                  src={track.thumbnailUrl}
                  alt={track.title}
                  class="w-full h-full object-cover"
                  loading="lazy"
                  on:error={(e) => handleCoverError(e, track.id)}
                />
              {/if}
              <div class="absolute bottom-2 right-2 w-8 h-8 rounded-full bg-crimson-500 text-white flex items-center justify-center shadow-lg opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all">
                <svg class="w-3.5 h-3.5 fill-current ml-0.5" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3" /></svg>
              </div>
            </div>
            <p class="text-[13px] font-semibold truncate w-full {isCur ? 'text-crimson-400' : 'text-zinc-100'}">{track.title}</p>
            <p class="text-xs text-muted tabular-nums truncate mt-0.5">{track.durationFormatted || ''}</p>
          </button>
        {/each}
      </div>
    </section>
  {/if}

  <TrackList
    title="Diskografi & Lagu Terkait"
    {tracks}
    {isLoading}
    hasMore={!!continuationToken}
    {isLoadingMore}
    emptyMessage="Tidak ada lagu yang ditemukan untuk artis ini."
    on:loadMore={handleLoadMore}
  />
</div>
