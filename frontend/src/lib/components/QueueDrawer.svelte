<script lang="ts">
  import { fly, fade } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import {
    queueStore,
    isAutoplayEnabled,
    toggleAutoplay,
  } from "../stores/queueStore";
  import { playerStore } from "../stores/playerStore";
  import { showToast } from "../stores/settingsStore";
  import { t } from "../stores/i18nStore";
  import { handleCoverError } from "../stores/offlineStore";

  $: items = $queueStore.items;
  $: currentIndex = $queueStore.currentIndex;
  $: isOpen = $queueStore.isDrawerOpen;
  $: isPlaying = $playerStore.isPlaying;

  function handlePlayQueueItem(index: number) {
    const track = queueStore.jumpToIndex(index);
    if (track) {
      playerStore.playTrack(track, undefined, true);
    }
  }

  function handleRemoveItem(e: MouseEvent, index: number) {
    e.stopPropagation();
    const removedItem = items[index];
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

  function handleDragOver(index: number, e: DragEvent) {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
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
  on:keydown={(e) => isOpen && e.key === "Escape" && queueStore.toggleDrawer(false)}
/>

{#if isOpen}
  <!-- Subtle click-outside backdrop -->
  <div
    class="fixed inset-0 bg-black/50 z-50 transition-opacity"
    transition:fade={{ duration: 200 }}
    on:click={() => queueStore.toggleDrawer(false)}
    role="presentation"
  ></div>

  <!-- Solid Matte Slide-over Queue Drawer docked between titlebar & footer -->
  <aside
    class="fixed top-9 right-0 bottom-[84px] w-full sm:w-[440px] md:w-[460px] max-w-[480px] bg-surface border-l border-white/[0.08] shadow-2xl flex flex-col z-50 select-none overflow-hidden"
    transition:fly={{ x: 480, duration: 280, easing: cubicOut }}
  >
    <!-- Drawer Header -->
    <div
      class="h-14 px-4 border-b border-white/[0.06] bg-surface flex items-center justify-between gap-3 shrink-0"
    >
      <!-- Left: Title + Song Count -->
      <div class="flex items-center gap-2 min-w-0">
        <h3 class="font-bold text-sm text-white truncate">
          {$t("queue_title")}
        </h3>
        <span class="text-xs tabular-nums text-muted shrink-0">
          ({items.length})
        </span>
      </div>

      <!-- Right: Toolbar Controls -->
      <div class="flex items-center gap-1.5 shrink-0">
        <!-- Autoplay Radio Toggle -->
        <button
          type="button"
          class="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer {$isAutoplayEnabled
            ? 'bg-crimson-500/20 text-crimson-300'
            : 'bg-surface-elevated text-zinc-400 hover:text-white hover:bg-surface-highlight'}"
          on:click={toggleAutoplay}
          title={$t("queue_autoplay_tip")}
        >
          <span>{$t("queue_autoplay")}</span>
        </button>

        {#if items.length > 1 && currentIndex >= 0}
          <button
            type="button"
            class="text-xs font-medium text-zinc-400 hover:text-white px-2 py-1 rounded-md hover:bg-surface-elevated transition-colors cursor-pointer"
            on:click={queueStore.clearUpcomingQueue}
            title={$t("queue_clear_upcoming_tip")}
          >
            {$t("queue_clear_upcoming")}
          </button>
        {/if}

        {#if items.length > 0}
          <button
            type="button"
            class="text-xs font-medium text-crimson-400 hover:text-crimson-300 px-2 py-1 rounded-md hover:bg-crimson-500/10 transition-colors cursor-pointer"
            on:click={queueStore.clearQueue}
            title={$t("queue_clear_all_tip")}
          >
            {$t("clear_all")}
          </button>
        {/if}

        <span class="w-px h-3.5 bg-white/10 mx-0.5"></span>

        <!-- Close Drawer Button -->
        <button
          type="button"
          class="w-7 h-7 rounded-md text-zinc-400 hover:text-white hover:bg-surface-elevated flex items-center justify-center transition-colors cursor-pointer"
          on:click={() => queueStore.toggleDrawer(false)}
          title={$t("close")}
          aria-label={$t("close")}
        >
          <svg
            class="w-4 h-4"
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
    </div>

    <!-- Items List -->
    <div class="flex-1 overflow-y-auto px-3 py-3 space-y-1 pb-4">
      {#if items.length === 0}
        <div
          class="h-full min-h-[300px] flex flex-col items-center justify-center text-center p-6 text-muted gap-3"
        >
          <div
            class="w-12 h-12 rounded-xl bg-surface-elevated flex items-center justify-center"
          >
            <svg
              class="w-6 h-6 text-muted"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
            >
              <line x1="8" y1="6" x2="21" y2="6"></line>
              <line x1="8" y1="12" x2="21" y2="12"></line>
              <line x1="8" y1="18" x2="21" y2="18"></line>
            </svg>
          </div>
          <div>
            <p class="text-xs font-semibold text-zinc-200">
              {$t("queue_empty")}
            </p>
            <span class="text-xs text-muted mt-1 block"
              >{$t("queue_empty_tip")}</span
            >
          </div>
        </div>
      {:else}
        {#each items as item, i (item.id + "-" + i)}
          <!-- Section Divider: Sebelumnya -->
          {#if currentIndex > 0 && i === 0}
            <div
              class="text-xs font-medium text-muted px-2 pt-1 pb-1"
            >
              {$t("queue_previous")} ({currentIndex})
            </div>
          {/if}

          <!-- Section Divider: Sedang Diputar -->
          {#if currentIndex >= 0 && i === currentIndex}
            <div
              class="text-xs font-semibold text-crimson-400 px-2 pt-2.5 pb-1"
            >
              {$t("queue_now_playing")}
            </div>
          {/if}

          <!-- Section Divider: Berikutnya -->
          {#if currentIndex >= 0 && i === currentIndex + 1}
            <div
              class="text-xs font-medium text-zinc-300 px-2 pt-3 pb-1 flex items-center justify-between"
            >
              <span>{$t("queue_upcoming")}</span>
              <span class="text-xs text-muted tabular-nums"
                >{items.length - currentIndex - 1}
                {$t("queue_songs_remaining")}</span
              >
            </div>
          {/if}

          <div
            class="group relative flex items-center gap-3 px-2.5 py-2 rounded-lg transition-colors {i ===
            currentIndex
              ? 'bg-surface-highlight'
              : 'hover:bg-surface-elevated'} {draggedIndex ===
            i
              ? 'opacity-40'
              : ''}"
            draggable="true"
            on:dragstart={(e) => handleDragStart(i, e)}
            on:dragover={(e) => handleDragOver(i, e)}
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

            <!-- Index / Animated Equalizer / Play icon on hover -->
            <div class="w-6 flex items-center justify-center shrink-0 relative z-10 pointer-events-none">
              {#if i === currentIndex && isPlaying}
                <div class="flex items-end gap-0.5 h-4">
                  <span
                    class="inline-block w-0.5 h-3 bg-crimson-400 rounded-xs animate-eq-bar animate-eq-bar-1"
                  ></span>
                  <span
                    class="inline-block w-0.5 h-4 bg-crimson-500 rounded-xs animate-eq-bar animate-eq-bar-2"
                  ></span>
                  <span
                    class="inline-block w-0.5 h-3 bg-crimson-400 rounded-xs animate-eq-bar animate-eq-bar-3"
                  ></span>
                </div>
              {:else if i === currentIndex}
                <svg class="w-3.5 h-3.5 text-crimson-400 fill-current" viewBox="0 0 24 24">
                  <polygon points="6 3 20 12 6 21 6 3"></polygon>
                </svg>
              {:else}
                <span
                  class="text-xs tabular-nums text-muted group-hover:hidden transition-colors"
                  >{i + 1}</span
                >
                <svg
                  class="w-3.5 h-3.5 text-zinc-200 hidden group-hover:block transition-colors"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <polygon points="6 3 20 12 6 21 6 3"></polygon>
                </svg>
              {/if}
            </div>

            <!-- Thumbnail -->
            <div
              class="w-11 h-11 rounded-md overflow-hidden bg-surface-highlight shrink-0 flex items-center justify-center relative z-10 pointer-events-none"
            >
              {#if item.thumbnailUrl}
                <img
                  src={item.thumbnailUrl}
                  alt={item.title}
                  width="44"
                  height="44"
                  class="w-full h-full object-cover"
                  on:error={(e) => handleCoverError(e, item.id)}
                />
              {:else}
                <svg
                  class="w-5 h-5 text-muted"
                  fill="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"
                  />
                </svg>
              {/if}
            </div>

            <!-- Track Info -->
            <div class="flex-1 min-w-0 pr-1 relative z-10 pointer-events-none">
              <span
                class="text-xs font-semibold truncate block {i === currentIndex
                  ? 'text-crimson-400'
                  : 'text-zinc-100'}"
                title={item.title}
              >
                {item.title}
              </span>
              <span class="text-xs text-zinc-400 truncate block mt-0.5"
                >{item.uploaderName}</span
              >
            </div>

            <!-- Duration & Actions -->
            <div class="flex items-center gap-1 shrink-0 relative z-10">
              <span
                class="text-xs tabular-nums text-muted group-hover:hidden pointer-events-none"
              >
                {item.durationFormatted || ""}
              </span>
              <!-- Grip Drag Indicator -->
              <span
                class="p-1.5 text-muted hover:text-white rounded-md hidden group-hover:flex items-center justify-center cursor-grab active:cursor-grabbing transition"
                title={$t("queue_drag_tip")}
              >
                <svg
                  class="w-3.5 h-3.5"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  viewBox="0 0 24 24"
                >
                  <circle cx="9" cy="7" r="1.2" fill="currentColor"></circle>
                  <circle cx="15" cy="7" r="1.2" fill="currentColor"></circle>
                  <circle cx="9" cy="12" r="1.2" fill="currentColor"></circle>
                  <circle cx="15" cy="12" r="1.2" fill="currentColor"></circle>
                  <circle cx="9" cy="17" r="1.2" fill="currentColor"></circle>
                  <circle cx="15" cy="17" r="1.2" fill="currentColor"></circle>
                </svg>
              </span>
              <button
                type="button"
                class="p-1.5 text-muted hover:text-crimson-400 hover:bg-crimson-500/10 rounded-md hidden group-hover:flex transition cursor-pointer"
                on:click|stopPropagation={(e) => handleRemoveItem(e, i)}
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
          </div>
        {/each}
      {/if}
    </div>
  </aside>
{/if}
