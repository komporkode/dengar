<script lang="ts">
  import { createEventDispatcher } from "svelte";
  import type { Playlist, SearchResultItem } from "../types";
  import TrackItem from "./TrackItem.svelte";
  import CoverDeck3D from "./CoverDeck3D.svelte";
  import { playerStore } from "../stores/playerStore";
  import { queueStore } from "../stores/queueStore";
  import { userDataStore } from "../stores/userDataStore";
  import {
    openEditPlaylistModal,
    openSharePlaylistModal,
  } from "../stores/playlistStore";
  import { showToast } from "../stores/settingsStore";
  import { t } from "../stores/i18nStore";

  export let playlist: Playlist;

  const dispatch = createEventDispatcher<{
    close: void;
  }>();

  $: tracks = playlist.tracks || [];
  let filterQuery = "";
  let sortBy: "default" | "title" | "artist" | "duration" = "default";

  $: displayTracks = (() => {
    let list = [...tracks];
    if (filterQuery.trim()) {
      const q = filterQuery.toLowerCase().trim();
      list = list.filter(
        (t) =>
          t.title.toLowerCase().includes(q) ||
          (t.uploaderName && t.uploaderName.toLowerCase().includes(q)),
      );
    }
    if (sortBy === "title") {
      list.sort((a, b) => a.title.localeCompare(b.title));
    } else if (sortBy === "artist") {
      list.sort((a, b) =>
        (a.uploaderName || "").localeCompare(b.uploaderName || ""),
      );
    } else if (sortBy === "duration") {
      list.sort((a, b) => (b.duration || 0) - (a.duration || 0));
    }
    return list;
  })();

  $: totalDurationFormatted = formatTotalDuration(tracks);

  function formatTotalDuration(items: SearchResultItem[]): string {
    if (!items || items.length === 0) return "";
    const totalSec = items.reduce((acc, item) => acc + (item.duration || 0), 0);
    if (totalSec <= 0) return "";
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    if (hrs > 0) {
      return `~${hrs} jam ${mins} mnt`;
    }
    return `~${mins} mnt`;
  }

  $: isCurrentListPlaying =
    tracks.length > 0 &&
    $playerStore.isPlaying &&
    tracks.some((t) => t.id === $playerStore.currentTrack?.id);

  function handlePlayAll() {
    if (tracks.length === 0) return;
    if (isCurrentListPlaying) {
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
    const current = queueStore.getCurrent();
    if (current) {
      playerStore.playTrack(current);
    }
  }

  async function handleDeletePlaylist() {
    if (window.confirm($t("confirm_delete_playlist"))) {
      await userDataStore.deletePlaylist(playlist.id);
      showToast("Playlist berhasil dihapus");
      dispatch("close");
    }
  }

  async function handleRemoveTrack(trackId: string) {
    await userDataStore.removeTrackFromPlaylist(playlist.id, trackId);
    showToast("Lagu dihapus dari playlist");
  }

  // Drag-and-Drop reordering (enabled in default sort & no filter)
  let draggedIdx: number | null = null;
  let dragOverIdx: number | null = null;
  $: canReorder = sortBy === "default" && !filterQuery.trim() && !isSelecting;

  function handleDragStart(idx: number, e: DragEvent) {
    if (!canReorder) return;
    draggedIdx = idx;
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(idx));
    }
  }

  function handleDragOver(idx: number, e: DragEvent) {
    if (!canReorder) return;
    e.preventDefault();
    dragOverIdx = idx;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
  }

  async function handleDrop(targetIdx: number, e: DragEvent) {
    if (!canReorder) return;
    e.preventDefault();
    if (draggedIdx !== null && draggedIdx !== targetIdx) {
      const reordered = [...tracks];
      const [moved] = reordered.splice(draggedIdx, 1);
      reordered.splice(targetIdx, 0, moved);
      await userDataStore.reorderPlaylistTracks(
        playlist.id,
        reordered.map((t) => t.id),
      );
      showToast("Urutan playlist disimpan");
    }
    draggedIdx = null;
    dragOverIdx = null;
  }

  function handleDragEnd() {
    draggedIdx = null;
    dragOverIdx = null;
  }

  // Multi-select bulk actions
  let isSelecting = false;
  let selectedIds = new Set<string>();

  $: if (playlist.id) {
    // Reset selection when switching playlists
    isSelecting = false;
    selectedIds = new Set<string>();
  }

  function toggleSelectMode() {
    isSelecting = !isSelecting;
    selectedIds = new Set<string>();
  }

  function toggleTrackSelection(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    selectedIds = next;
  }

  function toggleSelectAll() {
    if (selectedIds.size === displayTracks.length) {
      selectedIds = new Set<string>();
    } else {
      selectedIds = new Set(displayTracks.map((t) => t.id));
    }
  }

  function handlePlaySelected() {
    const chosen = displayTracks.filter((t) => selectedIds.has(t.id));
    if (chosen.length === 0) return;
    queueStore.setQueue(chosen, 0);
    playerStore.playTrack(chosen[0]);
    isSelecting = false;
    selectedIds = new Set<string>();
  }

  function handleQueueSelected() {
    const chosen = displayTracks.filter((t) => selectedIds.has(t.id));
    if (chosen.length === 0) return;
    for (const t of chosen) {
      queueStore.addToQueue(t);
    }
    showToast(`${chosen.length} lagu ditambahkan ke antrean`);
    isSelecting = false;
    selectedIds = new Set<string>();
  }

  async function handleBulkRemoveSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    await userDataStore.removeTracksFromPlaylist(playlist.id, ids);
    showToast(`${ids.length} lagu dihapus dari playlist`);
    isSelecting = false;
    selectedIds = new Set<string>();
  }
  function handlePlayDeckTrack(
    e: CustomEvent<{ track: SearchResultItem; index: number }>,
  ) {
    const { track, index } = e.detail;
    if ($playerStore.currentTrack?.id === track.id) {
      playerStore.togglePlay();
    } else {
      queueStore.setQueue(tracks, index);
      playerStore.playTrack(track);
    }
  }
</script>

<div class="w-full flex flex-col select-none">
  <!-- Matte Desktop Playlist Header with Right 3D Fanned Cover Deck -->
  <section class="relative overflow-hidden px-4 sm:px-8 py-6 border-b border-white/[0.06] bg-surface">
    <div class="relative z-10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
      <div class="min-w-0 flex-1 space-y-3.5">
        <div class="space-y-1">
          <p class="text-xs font-semibold text-crimson-400">Playlist</p>
          <h1 class="text-2xl sm:text-4xl font-bold text-white tracking-tight truncate">
            {playlist.name}
          </h1>
          {#if playlist.description}
            <p class="text-sm text-zinc-400 line-clamp-2 max-w-2xl">
              {playlist.description}
            </p>
          {/if}
          <p class="text-xs text-muted tabular-nums">
            {tracks.length} {$t("items_count")}{totalDurationFormatted ? ` • ${totalDurationFormatted}` : ""}
          </p>
        </div>

        <div class="flex items-center gap-2.5 flex-wrap">
          {#if tracks.length > 0}
            <button
              type="button"
              class="h-10 px-5 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors active:scale-95 cursor-pointer"
              on:click={handlePlayAll}
              title={isCurrentListPlaying ? $t("pause_all") : $t("play_all")}
              aria-label={isCurrentListPlaying ? $t("pause_all") : $t("play_all")}
            >
              {#if isCurrentListPlaying}
                <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <rect height="14" width="3.5" x="6" y="5"></rect>
                  <rect height="14" width="3.5" x="14.5" y="5"></rect>
                </svg>
                <span>{$t("pause_all")}</span>
              {:else}
                <svg class="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24">
                  <polygon points="5 3 19 12 5 21 5 3"></polygon>
                </svg>
                <span>{$t("play_all")}</span>
              {/if}
            </button>

            <button
              type="button"
              class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0"
              on:click={handleShuffleAll}
              title={$t("shuffle")}
              aria-label={$t("shuffle")}
            >
              <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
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
            class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0"
            on:click={() => openSharePlaylistModal(playlist)}
            title={$t("share_playlist")}
            aria-label={$t("share_playlist")}
          >
            <svg
              class="w-4 h-4 shrink-0"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              viewBox="0 0 24 24"
            >
              <circle cx="18" cy="5" r="3"></circle>
              <circle cx="6" cy="12" r="3"></circle>
              <circle cx="18" cy="19" r="3"></circle>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
              <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
            </svg>
          </button>

          <button
            type="button"
            class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-surface-highlight text-zinc-200 hover:text-white flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0"
            on:click={() => openEditPlaylistModal(playlist)}
            title={$t("edit_playlist")}
            aria-label={$t("edit_playlist")}
          >
            <svg
              class="w-4 h-4 shrink-0"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              viewBox="0 0 24 24"
            >
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"
              ></path>
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"
              ></path>
            </svg>
          </button>

          <button
            type="button"
            class="w-10 h-10 rounded-full bg-surface-elevated hover:bg-crimson-500/20 text-zinc-300 hover:text-crimson-300 flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0"
            on:click={handleDeletePlaylist}
            title={$t("delete_playlist")}
            aria-label={$t("delete_playlist")}
          >
            <svg
              class="w-4 h-4 shrink-0"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              viewBox="0 0 24 24"
            >
              <polyline points="3 6 5 6 21 6"></polyline>
              <path
                d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
              ></path>
            </svg>
          </button>
        </div>
      </div>

      <CoverDeck3D {tracks} emptyKind="playlist" on:playTrack={handlePlayDeckTrack} />
    </div>
  </section>

  <!-- Tracks Section -->
  <section class="px-3 sm:px-6 pt-4 pb-8">
    {#if tracks.length === 0}
      <div class="py-16 flex flex-col items-center justify-center text-center">
        <div
          class="w-14 h-14 rounded-xl bg-surface-elevated flex items-center justify-center mb-3 text-muted"
        >
          <svg
            class="w-7 h-7"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
        </div>
        <h4 class="text-sm font-semibold text-zinc-200">{$t("playlist_empty")}</h4>
        <p class="text-xs text-muted mt-1 max-w-sm">
          {$t("playlist_empty_tip")}
        </p>
      </div>
    {:else}
      <!-- Filter & Sort Bar -->
      <div
        class="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 mb-3"
      >
        <div class="relative flex-1 max-w-xs">
          <svg
            class="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            viewBox="0 0 24 24"
          >
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" x2="16.65" y1="21" y2="16.65"></line>
          </svg>
          <input
            type="text"
            placeholder={$t("search_in_playlist")}
            bind:value={filterQuery}
            class="w-full pl-9 pr-3 py-1.5 rounded-lg bg-surface-elevated border border-white/[0.08] text-xs text-white placeholder-zinc-400 outline-none focus:border-zinc-400 transition-colors"
          />
        </div>
        <div class="flex items-center gap-2 text-xs">
          <button
            type="button"
            class="px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer {isSelecting ? 'bg-crimson-500/20 text-crimson-300 border border-crimson-500/40' : 'bg-surface-elevated hover:bg-surface-highlight text-zinc-300 hover:text-white border border-transparent'}"
            on:click={toggleSelectMode}
          >
            {isSelecting ? "Selesai" : "Pilih"}
          </button>
          <span class="text-muted font-medium text-xs">{$t("sort_by")}</span>
          <select
            bind:value={sortBy}
            class="bg-surface-elevated border border-white/[0.08] text-zinc-200 text-xs rounded-lg px-2.5 py-1.5 outline-none cursor-pointer focus:border-zinc-400"
          >
            <option value="default" class="bg-surface-elevated">{$t("sort_default")}</option>
            <option value="title" class="bg-surface-elevated">{$t("sort_title")}</option>
            <option value="artist" class="bg-surface-elevated">{$t("sort_artist")}</option>
            <option value="duration" class="bg-surface-elevated"
              >{$t("sort_duration")}</option
            >
          </select>
        </div>
      </div>

      {#if isSelecting}
        <div class="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 mb-3 rounded-lg bg-surface-elevated border border-crimson-500/35 text-xs">
          <div class="flex items-center gap-3">
            <button
              type="button"
              class="px-2.5 py-1 rounded-md bg-surface-highlight hover:bg-white/15 text-zinc-100 font-semibold cursor-pointer"
              on:click={toggleSelectAll}
            >
              {selectedIds.size === displayTracks.length ? "Batal Pilih Semua" : "Pilih Semua"}
            </button>
            <span class="text-zinc-300 tabular-nums">{selectedIds.size} dipilih</span>
          </div>
          {#if selectedIds.size > 0}
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="px-3 py-1 rounded-md bg-crimson-600 hover:bg-crimson-500 text-white font-semibold cursor-pointer"
                on:click={handlePlaySelected}
              >
                Putar Pilihan
              </button>
              <button
                type="button"
                class="px-3 py-1 rounded-md bg-surface-highlight hover:bg-white/15 text-zinc-100 font-semibold cursor-pointer"
                on:click={handleQueueSelected}
              >
                + Antrean
              </button>
              <button
                type="button"
                class="px-3 py-1 rounded-md bg-red-500/20 hover:bg-red-500/30 text-red-300 font-semibold cursor-pointer"
                on:click={handleBulkRemoveSelected}
              >
                Hapus ({selectedIds.size})
              </button>
            </div>
          {/if}
        </div>
      {/if}

      <!-- Header Bar -->
      <div
        class="flex items-center gap-2.5 sm:gap-3.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-muted border-b border-white/[0.06] mb-1"
      >
        <div class="w-8 sm:w-9 shrink-0 text-center">#</div>
        <div class="flex-1 min-w-0">{$t("title_and_artist")}</div>
        <div class="hidden lg:block w-44 xl:w-56 shrink-0 pr-3">
          {$t("channel_or_artist")}
        </div>
        <div class="w-24 sm:w-28 shrink-0 text-right pr-1">
          {$t("quality_and_duration")}
        </div>
        <div class="w-16 sm:w-20 shrink-0 text-right pr-1">{$t("actions")}</div>
      </div>

      <!-- Tracks List (supports Drag & Drop reorder & Multi-select bulk mode) -->
      <div class="space-y-1">
        {#each displayTracks as track, idx (track.id)}
          <div
            class="flex items-center gap-2 rounded-lg transition-colors {dragOverIdx === idx && draggedIdx !== idx ? 'ring-1 ring-crimson-500/60 bg-surface-highlight' : ''} {draggedIdx === idx ? 'opacity-45' : ''}"
            draggable={canReorder}
            on:dragstart={(e) => handleDragStart(idx, e)}
            on:dragover={(e) => handleDragOver(idx, e)}
            on:drop={(e) => handleDrop(idx, e)}
            on:dragend={handleDragEnd}
            role="presentation"
          >
            {#if isSelecting}
              <button
                type="button"
                class="ml-2 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 cursor-pointer transition {selectedIds.has(track.id) ? 'bg-crimson-500 border-crimson-500 text-white' : 'border-white/25 bg-surface-elevated hover:border-white/50'}"
                on:click={() => toggleTrackSelection(track.id)}
                aria-label="Pilih lagu"
              >
                {#if selectedIds.has(track.id)}
                  <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" stroke-width="3" viewBox="0 0 24 24">
                    <polyline points="20 6 9 17 4 12"></polyline>
                  </svg>
                {/if}
              </button>
            {:else if canReorder}
              <span
                class="pl-1.5 text-muted hover:text-zinc-200 cursor-grab active:cursor-grabbing shrink-0 hidden sm:inline-flex"
                title="Geser untuk mengatur ulang urutan"
              >
                <svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                  <circle cx="9" cy="6" r="1.4"></circle>
                  <circle cx="15" cy="6" r="1.4"></circle>
                  <circle cx="9" cy="12" r="1.4"></circle>
                  <circle cx="15" cy="12" r="1.4"></circle>
                  <circle cx="9" cy="18" r="1.4"></circle>
                  <circle cx="15" cy="18" r="1.4"></circle>
                </svg>
              </span>
            {/if}
            <div
              class="flex-1 min-w-0"
              on:click={(e) => {
                if (isSelecting) {
                  e.stopPropagation();
                  toggleTrackSelection(track.id);
                }
              }}
              role="presentation"
            >
              <div class={isSelecting ? "pointer-events-none" : ""}>
                <TrackItem
                  {track}
                  index={idx}
                  tracksContext={displayTracks}
                  onRemove={() => handleRemoveTrack(track.id)}
                />
              </div>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>
</div>
