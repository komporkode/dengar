<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import type { SearchResultItem } from '../types'
  import { playerStore } from '../stores/playerStore'
  import { handleCoverError } from '../stores/offlineStore'
  import { extractCoverTintRgb } from '../utils/imageAspect'

  export let tracks: SearchResultItem[] = []
  export let emptyKind: 'playlist' | 'favorites' | 'history' = 'playlist'

  const dispatch = createEventDispatcher<{
    playTrack: { track: SearchResultItem; index: number }
  }>()

  interface DeckCardItem {
    track: SearchResultItem
    origIndex: number
  }

  $: featuredCards = (() => {
    const picked: DeckCardItem[] = []
    const seenUrls = new Set<string>()

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i]
      if (t.thumbnailUrl && !seenUrls.has(t.thumbnailUrl)) {
        seenUrls.add(t.thumbnailUrl)
        picked.push({ track: t, origIndex: i })
        if (picked.length >= 4) break
      }
    }

    if (picked.length < 4 && tracks.length > 0) {
      const usedIdx = new Set(picked.map((p) => p.origIndex))
      for (let i = 0; i < tracks.length && picked.length < 4; i++) {
        if (!usedIdx.has(i)) {
          picked.push({ track: tracks[i], origIndex: i })
        }
      }
    }

    return picked
  })()

  let tintRgb = '230, 30, 56'
  let lastTintKey = ''
  let tintReqId = 0

  $: {
    const lead = featuredCards[0]?.track
    const key = lead ? `${lead.id}:${lead.thumbnailUrl || ''}` : ''
    if (key !== lastTintKey) {
      lastTintKey = key
      const reqId = ++tintReqId
      if (!lead || !lead.thumbnailUrl) {
        tintRgb = '230, 30, 56'
      } else {
        extractCoverTintRgb(lead.id, lead.thumbnailUrl).then((rgb) => {
          if (reqId === tintReqId) {
            tintRgb = rgb
          }
        })
      }
    }
  }
</script>

<div class="relative shrink-0 self-end sm:self-center select-none">
  <!-- Subtle matte radial tint behind the 3D deck -->
  <div
    class="pointer-events-none absolute -inset-x-10 -inset-y-8 transition-opacity duration-500"
    style="background: radial-gradient(ellipse 68% 65% at 62% 52%, rgba({tintRgb}, 0.16) 0%, rgba({tintRgb}, 0.05) 48%, transparent 74%);"
    aria-hidden="true"
  ></div>

  {#if featuredCards.length > 0}
    <div
      class="deck-stage relative w-[224px] sm:w-[292px] md:w-[344px] lg:w-[376px] h-[146px] sm:h-[168px]"
      style="--deck-count: {featuredCards.length};"
    >
      {#each featuredCards as item, idx (item.track.id + '-' + item.origIndex)}
        {@const isCurrent = $playerStore.currentTrack?.id === item.track.id}
        {@const isPlaying = isCurrent && $playerStore.isPlaying}
        <button
          type="button"
          class="deck-card group absolute top-1/2 w-[124px] h-[124px] sm:w-[144px] sm:h-[144px] lg:w-[152px] lg:h-[152px] rounded-lg overflow-hidden bg-surface-highlight cursor-pointer border p-0 {isCurrent
            ? 'border-crimson-500'
            : 'border-white/15 hover:border-white/35'}"
          style="--idx: {idx};"
          on:click={() =>
            dispatch('playTrack', { track: item.track, index: item.origIndex })}
          title={isPlaying ? `Jeda: ${item.track.title}` : `Putar: ${item.track.title}`}
          aria-label={isPlaying ? `Jeda ${item.track.title}` : `Putar ${item.track.title}`}
        >
          {#if item.track.thumbnailUrl}
            <img
              src={item.track.thumbnailUrl}
              alt={item.track.title}
              width="152"
              height="152"
              fetchpriority={idx === 0 ? 'high' : undefined}
              class="w-full h-full object-cover"
              on:error={(e) => handleCoverError(e, item.track.id)}
            />
          {:else}
            <div class="w-full h-full flex items-center justify-center text-muted">
              <svg class="w-8 h-8" fill="currentColor" viewBox="0 0 24 24">
                <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
              </svg>
            </div>
          {/if}

          <!-- Hover Play/Pause Overlay -->
          <div
            class="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-200"
          >
            <span
              class="w-9 h-9 rounded-full bg-crimson-500 text-white flex items-center justify-center shadow-lg"
            >
              {#if isPlaying}
                <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24">
                  <rect height="14" width="3.5" x="6" y="5"></rect>
                  <rect height="14" width="3.5" x="14.5" y="5"></rect>
                </svg>
              {:else}
                <svg class="w-4 h-4 fill-current ml-0.5" viewBox="0 0 24 24">
                  <polygon points="5 3 19 12 5 21 5 3"></polygon>
                </svg>
              {/if}
            </span>
          </div>

          <!-- Active Track Indicator Badge -->
          {#if isCurrent}
            <span
              class="absolute bottom-2 right-2 px-1.5 py-1 rounded-md bg-obsidian/85 border border-crimson-500/40 flex items-end gap-0.5 pointer-events-none"
              aria-hidden="true"
            >
              {#if isPlaying}
                <span class="inline-block w-0.5 h-2.5 bg-crimson-400 rounded-sm animate-eq-bar animate-eq-bar-1"></span>
                <span class="inline-block w-0.5 h-3.5 bg-crimson-500 rounded-sm animate-eq-bar animate-eq-bar-2"></span>
                <span class="inline-block w-0.5 h-2 bg-crimson-400 rounded-sm animate-eq-bar animate-eq-bar-3"></span>
              {:else}
                <span class="inline-block w-0.5 h-1.5 bg-crimson-400 rounded-sm"></span>
                <span class="inline-block w-0.5 h-2.5 bg-crimson-500 rounded-sm"></span>
                <span class="inline-block w-0.5 h-1.5 bg-crimson-400 rounded-sm"></span>
              {/if}
            </span>
          {/if}
        </button>
      {/each}
    </div>
  {:else}
    <!-- Empty State: Matte 3D Placeholder Card -->
    <div class="deck-stage relative w-[160px] sm:w-[190px] h-[140px] sm:h-[160px]">
      <div
        class="deck-empty-card absolute right-2 top-1/2 w-[124px] h-[124px] sm:w-[144px] sm:h-[144px] rounded-lg bg-surface-elevated border border-white/[0.08] flex items-center justify-center text-muted"
      >
        {#if emptyKind === 'favorites'}
          <svg class="w-10 h-10 text-crimson-400/80" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>
          </svg>
        {:else if emptyKind === 'history'}
          <svg class="w-10 h-10 text-crimson-400/80" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>
        {:else}
          <svg class="w-10 h-10 text-muted" fill="none" stroke="currentColor" stroke-width="1.8" viewBox="0 0 24 24">
            <path d="M9 18V5l12-2v13"></path>
            <circle cx="6" cy="18" r="3"></circle>
            <circle cx="18" cy="16" r="3"></circle>
          </svg>
        {/if}
      </div>
    </div>
  {/if}
</div>

<style>
  .deck-stage {
    perspective: 1000px;
    perspective-origin: 48% 46%;
    --deck-step: 32px;
  }

  @media (min-width: 640px) {
    .deck-stage {
      --deck-step: 46px;
    }
  }

  @media (min-width: 1024px) {
    .deck-stage {
      --deck-step: 56px;
    }
  }

  .deck-stage:hover {
    --deck-step: 38px;
  }

  @media (min-width: 640px) {
    .deck-stage:hover {
      --deck-step: 54px;
    }
  }

  @media (min-width: 1024px) {
    .deck-stage:hover {
      --deck-step: 64px;
    }
  }

  .deck-card {
    right: calc((var(--deck-count) - 1 - var(--idx)) * var(--deck-step));
    z-index: calc(40 - var(--idx) * 10);
    transform: translateY(calc(-50% + var(--idx) * 4px))
      rotateY(calc(-13deg - var(--idx) * 3.5deg))
      rotateX(4deg)
      scale(calc(1 - var(--idx) * 0.065));
    filter: brightness(calc(1 - var(--idx) * 0.14));
    box-shadow: -12px 14px 26px rgba(0, 0, 0, 0.55);
    transform-origin: center center;
    backface-visibility: hidden;
    transition:
      right 0.28s cubic-bezier(0.22, 1, 0.36, 1),
      transform 0.28s cubic-bezier(0.22, 1, 0.36, 1),
      filter 0.24s ease,
      border-color 0.2s ease,
      box-shadow 0.28s ease;
  }

  .deck-card:hover,
  .deck-card:focus-visible {
    z-index: 50;
    transform: translateY(calc(-50% - 10px)) rotateY(-4deg) rotateX(0deg) scale(1.04);
    filter: brightness(1);
    box-shadow: -8px 18px 32px rgba(0, 0, 0, 0.68);
  }

  .deck-empty-card {
    transform: translateY(-50%) rotateY(-12deg) rotateX(3deg);
    box-shadow: -10px 14px 24px rgba(0, 0, 0, 0.45);
  }

  @media (prefers-reduced-motion: reduce) {
    .deck-card {
      transition: none;
    }
  }
</style>
