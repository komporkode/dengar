<script lang="ts">
  import { createEventDispatcher, onDestroy, onMount } from "svelte";
  import type { SearchFilter } from "../types";
  import { GetSearchSuggestions } from "../../../wailsjs/go/main/App";
  import { queueStore } from "../stores/queueStore";
  import { toggleCommandPalette } from "../stores/settingsStore";
  import { t } from "../stores/i18nStore";

  export let query = "";
  export let isLoading = false;

  const dispatch = createEventDispatcher<{
    search: { query: string; filter: SearchFilter };
  }>();

  let queueCount = 0;
  $: queueCount = $queueStore.items.length;

  const RECENT_KEY = "dengar_recent_searches";
  let recentSearches: string[] = [];
  let liveSuggestions: string[] = [];
  let highlightIndex = -1;
  let isFocused = false;
  let suggestTimer: any = null;
  let suggestReqId = 0;

  onMount(() => {
    loadRecentSearches();
  });

  onDestroy(() => {
    clearTimeout(suggestTimer);
  });

  function loadRecentSearches() {
    if (typeof localStorage === "undefined") return;
    try {
      const data = localStorage.getItem(RECENT_KEY);
      recentSearches = data ? JSON.parse(data) : [];
    } catch {
      recentSearches = [];
    }
  }

  function saveRecentSearch(term: string) {
    if (!term || typeof localStorage === "undefined") return;
    try {
      const filtered = recentSearches.filter(
        (s) => s.toLowerCase() !== term.toLowerCase(),
      );
      const updated = [term, ...filtered].slice(0, 10);
      recentSearches = updated;
      localStorage.setItem(RECENT_KEY, JSON.stringify(updated));
    } catch {}
  }

  function removeRecentSearch(term: string, e: MouseEvent) {
    e.stopPropagation();
    recentSearches = recentSearches.filter((s) => s !== term);
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(RECENT_KEY, JSON.stringify(recentSearches));
    }
  }

  function clearAllRecentSearches(e: MouseEvent) {
    e.stopPropagation();
    recentSearches = [];
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(RECENT_KEY);
    }
  }

  function selectRecent(term: string) {
    query = term;
    isFocused = false;
    highlightIndex = -1;
    triggerSearch();
  }

  $: activeDropdownItems =
    query.trim().length >= 2 ? liveSuggestions : recentSearches;

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "ArrowDown" && isFocused && activeDropdownItems.length > 0) {
      e.preventDefault();
      highlightIndex = (highlightIndex + 1) % activeDropdownItems.length;
    } else if (e.key === "ArrowUp" && isFocused && activeDropdownItems.length > 0) {
      e.preventDefault();
      highlightIndex =
        (highlightIndex - 1 + activeDropdownItems.length) %
        activeDropdownItems.length;
    } else if (e.key === "Enter") {
      if (isFocused && highlightIndex >= 0 && activeDropdownItems[highlightIndex]) {
        query = activeDropdownItems[highlightIndex];
      }
      triggerSearch();
    } else if (e.key === "Escape") {
      isFocused = false;
      highlightIndex = -1;
    }
  }

  function clearQuery() {
    query = "";
    liveSuggestions = [];
    highlightIndex = -1;
    isFocused = false;
    dispatch("search", { query: "", filter: "music_songs" });
  }

  function handleInput(e: Event) {
    const val = (e.target as HTMLInputElement).value;
    query = val;
    highlightIndex = -1;
    const trimmed = val.trim();
    clearTimeout(suggestTimer);
    if (!trimmed) {
      liveSuggestions = [];
      dispatch("search", { query: "", filter: "music_songs" });
      return;
    }
    if (trimmed.length < 2) {
      liveSuggestions = [];
      return;
    }
    const reqId = ++suggestReqId;
    suggestTimer = setTimeout(async () => {
      try {
        const res = await GetSearchSuggestions(trimmed);
        if (reqId === suggestReqId) {
          liveSuggestions = res || [];
        }
      } catch {
        if (reqId === suggestReqId) {
          liveSuggestions = [];
        }
      }
    }, 140);
  }

  function triggerSearch() {
    const q = query.trim();
    if (q) {
      saveRecentSearch(q);
    }
    isFocused = false;
    highlightIndex = -1;
    dispatch("search", { query: q, filter: "music_songs" });
  }
</script>

<section
  class="sticky top-0 z-30 px-4 sm:px-8 py-3.5 bg-obsidian border-b border-white/[0.06] select-none"
>
  <!-- Search Input Bar & Top Right Actions -->
  <div class="flex items-center justify-between gap-2.5 sm:gap-4">
    <!-- Search Bar Input with Clickable Magnifying Glass -->
    <div class="relative flex-1 max-w-2xl">
      <button
        type="button"
        class="absolute inset-y-0 left-0 pl-3.5 pr-2 flex items-center text-zinc-400 hover:text-crimson-400 active:scale-90 transition cursor-pointer z-10"
        on:click={triggerSearch}
        title="Cari (Enter)"
        aria-label="Cari"
      >
        <svg
          class="w-4 h-4"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          viewBox="0 0 24 24"
        >
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" x2="16.65" y1="21" y2="16.65"></line>
        </svg>
      </button>

      <input
        class="w-full pl-10 pr-24 py-2.5 bg-surface-elevated hover:bg-surface-highlight focus:bg-surface-elevated border border-white/[0.08] focus:border-zinc-400 rounded-lg text-sm font-medium text-white placeholder-zinc-400 outline-none transition-colors duration-150"
        placeholder={$t("search_placeholder")}
        type="text"
        bind:value={query}
        on:input={handleInput}
        on:keydown={handleKeydown}
        on:focus={() => {
          loadRecentSearches();
          isFocused = true;
        }}
        on:blur={() =>
          setTimeout(() => {
            isFocused = false;
          }, 200)}
      />
      <div
        class="absolute inset-y-0 right-0 pr-3 flex items-center gap-1.5 z-10"
      >
        {#if isLoading}
          <div
            class="w-4 h-4 border-2 border-white/20 border-t-crimson-500 rounded-full animate-spin"
          ></div>
        {:else if query.length > 0}
          <button
            type="button"
            class="p-1 text-zinc-400 hover:text-white transition cursor-pointer"
            on:click={clearQuery}
            title="Hapus teks"
            aria-label="Hapus teks"
          >
            <svg
              class="w-3.5 h-3.5"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              viewBox="0 0 24 24"
            >
              <path d="M18 6L6 18M6 6l12 12"></path>
            </svg>
          </button>
        {/if}
        <kbd
          class="hidden sm:inline-block px-1.5 py-0.5 text-xs font-medium text-muted bg-surface-highlight rounded"
          >Enter</kbd
        >
      </div>

      <!-- Autocomplete / Recent Searches Dropdown Panel -->
      {#if isFocused && (query.trim().length >= 2 ? liveSuggestions.length > 0 : recentSearches.length > 0)}
        <div
          class="absolute left-0 right-0 top-full mt-2 bg-surface-elevated border border-white/[0.1] rounded-xl p-2 shadow-2xl z-50 animate-slide-down"
        >
          {#if query.trim().length >= 2}
            <div class="px-3 py-1.5 text-xs font-medium text-muted border-b border-white/[0.06] mb-1">
              Saran Pencarian Instan
            </div>
            <div class="max-h-60 overflow-y-auto divide-y divide-white/[0.04]">
              {#each liveSuggestions as sug, idx}
                <button
                  type="button"
                  class="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg cursor-pointer transition-colors group text-left border-0 {idx === highlightIndex ? 'bg-surface-highlight text-white' : 'hover:bg-surface-highlight bg-transparent'}"
                  on:mousedown|preventDefault={() => selectRecent(sug)}
                >
                  <svg class="w-3.5 h-3.5 text-crimson-400 shrink-0" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <circle cx="11" cy="11" r="8"></circle>
                    <line x1="21" x2="16.65" y1="21" y2="16.65"></line>
                  </svg>
                  <span class="text-xs text-zinc-200 group-hover:text-white truncate">{sug}</span>
                </button>
              {/each}
            </div>
          {:else}
            <div
              class="flex items-center justify-between px-3 py-1.5 text-xs font-medium text-muted border-b border-white/[0.06] mb-1"
            >
              <span class="flex items-center gap-1.5">
                <svg
                  class="w-3.5 h-3.5 text-zinc-400"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <circle cx="12" cy="12" r="10"></circle>
                  <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
                {$t("recent_searches")}
              </span>
              <button
                type="button"
                class="text-muted hover:text-crimson-400 text-xs transition cursor-pointer"
                on:mousedown|preventDefault={clearAllRecentSearches}
              >
                {$t("clear_all")}
              </button>
            </div>
            <div class="max-h-60 overflow-y-auto divide-y divide-white/[0.04]">
              {#each recentSearches as term, idx}
                <div
                  class="relative flex items-center justify-between px-3 py-2 rounded-lg transition-colors group {idx === highlightIndex ? 'bg-surface-highlight text-white' : 'hover:bg-surface-highlight'}"
                >
                  <button
                    type="button"
                    class="absolute inset-0 z-0 rounded-lg cursor-pointer bg-transparent border-0"
                    on:mousedown|preventDefault={() => selectRecent(term)}
                    aria-label="Cari ulang {term}"
                  ></button>
                  <div class="flex items-center gap-2.5 min-w-0 relative z-10 pointer-events-none">
                    <svg
                      class="w-3.5 h-3.5 text-muted group-hover:text-zinc-300 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      viewBox="0 0 24 24"
                    >
                      <circle cx="11" cy="11" r="8"></circle>
                      <line x1="21" x2="16.65" y1="21" y2="16.65"></line>
                    </svg>
                    <span
                      class="text-xs text-zinc-200 group-hover:text-white truncate"
                      >{term}</span
                    >
                  </div>
                  <button
                    type="button"
                    class="relative z-10 p-1 text-muted hover:text-white transition opacity-0 group-hover:opacity-100 cursor-pointer"
                    on:mousedown|preventDefault|stopPropagation={(e) =>
                      removeRecentSearch(term, e)}
                    title="Hapus riwayat ini"
                    aria-label="Hapus riwayat ini"
                  >
                    <svg
                      class="w-3 h-3"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      viewBox="0 0 24 24"
                    >
                      <line x1="18" y1="6" x2="6" y2="18"></line>
                      <line x1="6" y1="6" x2="18" y2="18"></line>
                    </svg>
                  </button>
                </div>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    </div>

    <!-- Top Right Action Controls -->
    <div class="flex items-center gap-2 shrink-0">
      <button
        type="button"
        class="hidden sm:flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-elevated hover:bg-surface-highlight text-xs text-zinc-300 hover:text-white transition-colors cursor-pointer"
        on:click={toggleCommandPalette}
        title="Buka Command Palette (Ctrl+K)"
        aria-label="Buka Command Palette"
      >
        <span class="text-xs font-medium">Aksi Cepat</span>
        <kbd class="px-1.5 py-0.5 text-xs bg-surface-highlight rounded text-zinc-300">Ctrl+K</kbd>
      </button>

      <button
        type="button"
        class="flex items-center gap-2 px-3 py-2 rounded-lg transition-colors cursor-pointer {$queueStore.isDrawerOpen
          ? 'bg-surface-highlight text-white'
          : 'bg-surface-elevated text-zinc-300 hover:text-white hover:bg-surface-highlight'}"
        on:click={() => queueStore.toggleDrawer()}
        title={$t("nav_queue")}
        aria-label={$t("nav_queue")}
      >
        <svg
          class="w-4 h-4 {$queueStore.isDrawerOpen
            ? 'text-crimson-400'
            : 'text-zinc-300'}"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          viewBox="0 0 24 24"
        >
          <line x1="8" y1="6" x2="21" y2="6"></line>
          <line x1="8" y1="12" x2="21" y2="12"></line>
          <line x1="8" y1="18" x2="21" y2="18"></line>
          <line x1="3" y1="6" x2="3.01" y2="6"></line>
          <line x1="3" y1="12" x2="3.01" y2="12"></line>
          <line x1="3" y1="18" x2="3.01" y2="18"></line>
        </svg>
        <span class="text-xs font-semibold hidden md:inline"
          >{$t("nav_queue")}</span
        >
        {#if queueCount > 0}
          <span
            class="px-1.5 py-0.5 rounded-full bg-crimson-600 text-xs font-semibold text-white tabular-nums leading-none"
          >
            {queueCount}
          </span>
        {/if}
      </button>
    </div>
  </div>
</section>
