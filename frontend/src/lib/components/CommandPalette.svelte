<script lang="ts">
  import { createEventDispatcher, onDestroy, tick } from "svelte";
  import { fade, scale } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import { GetSearchSuggestions } from "../../../wailsjs/go/main/App";
  import { playerStore } from "../stores/playerStore";
  import { queueStore } from "../stores/queueStore";
  import { userDataStore } from "../stores/userDataStore";
  import { activePlaylistId } from "../stores/playlistStore";
  import {
    isCommandPaletteOpen,
    toggleEqualizer,
    toggleNowPlaying,
    toggleSidebar,
    enterMiniPlayer,
    isSettingsOpen,
  } from "../stores/settingsStore";
  import { openSleepTimerModal } from "../stores/sleepTimerStore";
  import type { NavigationTab } from "../types";

  const dispatch = createEventDispatcher<{
    navigate: NavigationTab;
    search: string;
  }>();

  interface PaletteItem {
    id: string;
    group: string;
    label: string;
    hint?: string;
    action: () => void;
  }

  let inputEl: HTMLInputElement | null = null;
  let query = "";
  let selectedIndex = 0;
  let suggestions: string[] = [];
  let suggestTimer: any = null;
  let suggestReqId = 0;

  $: isOpen = $isCommandPaletteOpen;

  $: if (isOpen) {
    query = "";
    suggestions = [];
    selectedIndex = 0;
    tick().then(() => {
      inputEl?.focus();
    });
  }

  function closePalette() {
    isCommandPaletteOpen.set(false);
    clearTimeout(suggestTimer);
  }

  function handleQueryInput(e: Event) {
    query = (e.target as HTMLInputElement).value;
    selectedIndex = 0;
    const trimmed = query.trim();
    clearTimeout(suggestTimer);
    if (trimmed.length < 2) {
      suggestions = [];
      return;
    }
    const reqId = ++suggestReqId;
    suggestTimer = setTimeout(async () => {
      try {
        const res = await GetSearchSuggestions(trimmed);
        if (reqId === suggestReqId) {
          suggestions = (res || []).slice(0, 5);
        }
      } catch {
        if (reqId === suggestReqId) suggestions = [];
      }
    }, 120);
  }

  onDestroy(() => {
    clearTimeout(suggestTimer);
  });

  function runSearch(term: string) {
    const q = term.trim();
    if (!q) return;
    closePalette();
    dispatch("search", q);
  }

  function navigateTab(tab: NavigationTab) {
    closePalette();
    if (tab === "settings") {
      isSettingsOpen.set(true);
    } else {
      isSettingsOpen.set(false);
    }
    dispatch("navigate", tab);
  }

  $: baseItems = [
    {
      id: "act-play",
      group: "Aksi Cepat",
      label: $playerStore.isPlaying ? "Jeda Pemutaran" : "Putar / Lanjutkan Musik",
      hint: "Spasi",
      action: () => {
        closePalette();
        playerStore.togglePlay();
      },
    },
    {
      id: "act-next",
      group: "Aksi Cepat",
      label: "Lagu Selanjutnya",
      hint: "L",
      action: () => {
        closePalette();
        playerStore.playNext();
      },
    },
    {
      id: "act-prev",
      group: "Aksi Cepat",
      label: "Lagu Sebelumnya",
      hint: "J",
      action: () => {
        closePalette();
        playerStore.playPrev();
      },
    },
    {
      id: "act-np",
      group: "Aksi Cepat",
      label: "Buka Now Playing Layar Penuh",
      hint: "Immersive",
      action: () => {
        closePalette();
        toggleNowPlaying();
      },
    },
    {
      id: "act-eq",
      group: "Aksi Cepat",
      label: "Buka Equalizer 5-Band",
      hint: "Audio",
      action: () => {
        closePalette();
        toggleEqualizer();
      },
    },
    {
      id: "act-timer",
      group: "Aksi Cepat",
      label: "Atur Sleep Timer",
      hint: "Timer",
      action: () => {
        closePalette();
        openSleepTimerModal();
      },
    },
    {
      id: "act-queue",
      group: "Aksi Cepat",
      label: "Buka / Tutup Antrean Lagu",
      hint: "Queue",
      action: () => {
        closePalette();
        queueStore.toggleDrawer();
      },
    },
    {
      id: "act-mini",
      group: "Aksi Cepat",
      label: "Masuk ke Mode Mini Player",
      hint: "Ctrl+M",
      action: () => {
        closePalette();
        enterMiniPlayer();
      },
    },
    {
      id: "act-sidebar",
      group: "Aksi Cepat",
      label: "Ciutkan / Perluas Sidebar",
      action: () => {
        closePalette();
        toggleSidebar();
      },
    },
    {
      id: "nav-search",
      group: "Navigasi",
      label: "Eksplorasi & Cari",
      action: () => navigateTab("search"),
    },
    {
      id: "nav-foryou",
      group: "Navigasi",
      label: "Untuk Anda (Personal Mix)",
      action: () => navigateTab("foryou"),
    },
    {
      id: "nav-fav",
      group: "Navigasi",
      label: "Lagu Favorit",
      action: () => navigateTab("favorites"),
    },
    {
      id: "nav-hist",
      group: "Navigasi",
      label: "Riwayat Putar",
      action: () => navigateTab("history"),
    },
    {
      id: "nav-offline",
      group: "Navigasi",
      label: "Tersimpan / Offline",
      action: () => navigateTab("offline"),
    },
    {
      id: "nav-settings",
      group: "Navigasi",
      label: "Pengaturan Aplikasi",
      action: () => navigateTab("settings"),
    },
    ...$userDataStore.playlists.map((pl) => ({
      id: `pl-${pl.id}`,
      group: "Playlist Saya",
      label: pl.name,
      hint: `${pl.tracks?.length || 0} lagu`,
      action: () => {
        activePlaylistId.set(pl.id);
        navigateTab("playlist");
      },
    })),
  ] as PaletteItem[];

  $: filteredItems = (() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];
    if (q) {
      list.push({
        id: "direct-search",
        group: "Pencarian YouTube Music",
        label: `Cari "${query.trim()}"`,
        hint: "Enter",
        action: () => runSearch(query.trim()),
      });
      for (const sug of suggestions) {
        if (sug.toLowerCase() !== q) {
          list.push({
            id: `sug-${sug}`,
            group: "Saran Cepat",
            label: sug,
            hint: "Cari",
            action: () => runSearch(sug),
          });
        }
      }
      for (const item of baseItems) {
        if (
          item.label.toLowerCase().includes(q) ||
          item.group.toLowerCase().includes(q)
        ) {
          list.push(item);
        }
      }
    } else {
      list.push(...baseItems);
    }
    return list;
  })();

  $: if (selectedIndex >= filteredItems.length) {
    selectedIndex = Math.max(0, filteredItems.length - 1);
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!isOpen) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        selectedIndex = (selectedIndex + 1) % filteredItems.length;
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filteredItems.length > 0) {
        selectedIndex = (selectedIndex - 1 + filteredItems.length) % filteredItems.length;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filteredItems[selectedIndex];
      if (target) {
        target.action();
      } else if (query.trim()) {
        runSearch(query.trim());
      }
    }
  }
</script>

{#if isOpen}
  <div
    class="fixed inset-0 z-[70] bg-black/60 backdrop-blur-sm flex items-start justify-center pt-[12vh] px-4 select-none"
    transition:fade={{ duration: 140 }}
    on:click={closePalette}
    role="presentation"
  >
    <div
      class="w-full max-w-xl bg-surface border border-white/[0.1] rounded-xl shadow-2xl overflow-hidden"
      transition:scale={{ start: 0.96, duration: 150, easing: cubicOut }}
      on:click|stopPropagation
      on:keydown={handleKeydown}
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
      tabindex="-1"
    >
      <!-- Search / Command Input -->
      <div class="flex items-center gap-3 px-4 py-3.5 border-b border-white/[0.08]">
        <svg class="w-4 h-4 text-crimson-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" x2="16.65" y1="21" y2="16.65"></line>
        </svg>
        <input
          bind:this={inputEl}
          type="text"
          value={query}
          on:input={handleQueryInput}
          placeholder="Ketik perintah, nama playlist, atau cari lagu..."
          class="flex-1 bg-transparent text-sm text-white placeholder-zinc-400 outline-none"
        />
        <kbd class="px-1.5 py-0.5 text-xs text-muted bg-surface-elevated rounded">Esc</kbd>
      </div>

      <!-- Results List -->
      <div class="max-h-[54vh] overflow-y-auto p-2 space-y-0.5">
        {#if filteredItems.length === 0}
          <div class="py-10 text-center text-xs text-muted">
            Tidak ada perintah atau playlist yang cocok.
          </div>
        {:else}
          {#each filteredItems as item, i (item.id)}
            <button
              type="button"
              class="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer {i === selectedIndex ? 'bg-surface-highlight text-white' : 'text-zinc-300 hover:bg-surface-elevated'}"
              on:mouseenter={() => (selectedIndex = i)}
              on:click={item.action}
            >
              <div class="min-w-0 flex items-center gap-2.5">
                <span class="text-xs px-1.5 py-0.5 rounded bg-surface-elevated text-muted shrink-0">
                  {item.group}
                </span>
                <span class="text-xs sm:text-sm font-medium truncate">{item.label}</span>
              </div>
              {#if item.hint}
                <span class="text-xs text-muted shrink-0">{item.hint}</span>
              {/if}
            </button>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}
