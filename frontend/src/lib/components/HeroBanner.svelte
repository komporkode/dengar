<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { handleCoverError } from '../stores/offlineStore'
  import { isYouTubeLetterboxThumbnail } from '../utils/imageAspect'

  export let tag = ''
  export let title = ''
  export let subtitle = ''
  export let imageUrl = ''
  export let playLabel = 'Putar Sekarang'
  export let isPlaying = false
  export let showPlay = true
  export let showShuffle = true
  export let shuffleTitle = 'Putar Acak'
  export let trackId: string | undefined = undefined
  export let heightClass = 'h-[210px] sm:h-[230px] md:h-[245px]'

  const dispatch = createEventDispatcher<{
    play: void
    shuffle: void
  }>()

  let imgFailed = false
  let isLetterbox = false
  let lastImageUrl = ''

  $: if (imageUrl !== lastImageUrl) {
    lastImageUrl = imageUrl
    imgFailed = false
    isLetterbox = false
  }

  function onImgLoad(e: Event) {
    const img = e.currentTarget as HTMLImageElement | null
    if (!img) return
    isLetterbox = isYouTubeLetterboxThumbnail(imageUrl, img.naturalWidth, img.naturalHeight)
  }

  function onImgError(e: Event) {
    imgFailed = true
    handleCoverError(e, trackId)
  }
</script>

<!-- Editorial Hero Banner with right-pinned landscape/square cover dissolve -->
<div
  class="relative overflow-hidden rounded-xl {heightClass} bg-surface border border-white/[0.06] p-5 sm:p-6 md:p-7 select-none transition-colors group"
>
  {#if imageUrl && !imgFailed}
    <div
      class="absolute right-0 top-0 bottom-0 h-full pointer-events-none select-none overflow-hidden z-0 flex justify-end"
    >
      <div class="relative h-full flex items-center justify-end banner-img-container {isLetterbox ? 'aspect-video' : ''}">
        <img
          src={imageUrl}
          alt={title || 'Sampul pilihan'}
          fetchpriority="high"
          class="{isLetterbox
            ? 'w-full h-full object-cover'
            : 'block h-full w-auto max-w-none object-contain'} opacity-90 transition-transform duration-500 group-hover:scale-[1.015]"
          on:load={onImgLoad}
          on:error={onImgError}
        />
        <div class="absolute inset-0 banner-image-vignette pointer-events-none"></div>
      </div>
    </div>
    <div class="absolute inset-0 banner-text-scrim pointer-events-none z-[1]"></div>
  {/if}

  <!-- Left Content Column -->
  <div class="relative z-10 flex flex-col justify-between h-full max-w-xl">
    <div class="space-y-1.5">
      {#if tag}
        <p class="text-xs font-semibold text-crimson-400">
          {tag}
        </p>
      {/if}

      <h1 class="text-2xl sm:text-3xl font-bold text-white tracking-tight leading-tight line-clamp-2">
        {title}
      </h1>

      {#if subtitle}
        <p class="text-sm text-zinc-300 line-clamp-1 max-w-lg">
          {subtitle}
        </p>
      {/if}
    </div>

    <div class="flex items-center gap-2.5 pt-2 flex-wrap">
      {#if showPlay}
        <button
          type="button"
          class="h-10 sm:h-11 px-5 sm:px-6 rounded-full bg-crimson-600 hover:bg-crimson-500 text-white font-semibold text-sm inline-flex items-center gap-2 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
          on:click={() => dispatch('play')}
          title={playLabel}
          aria-label={playLabel}
        >
          {#if isPlaying}
            <svg class="w-4 h-4 fill-current shrink-0" viewBox="0 0 24 24">
              <rect height="14" width="3.5" x="6" y="5"></rect>
              <rect height="14" width="3.5" x="14.5" y="5"></rect>
            </svg>
            <span>Jeda</span>
          {:else}
            <svg class="w-4 h-4 fill-current shrink-0 ml-0.5" viewBox="0 0 24 24">
              <polygon points="5 3 19 12 5 21 5 3"></polygon>
            </svg>
            <span>{playLabel}</span>
          {/if}
        </button>
      {/if}

      {#if showShuffle}
        <button
          type="button"
          class="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-surface-highlight/90 hover:bg-white/15 text-zinc-100 flex items-center justify-center transition-colors active:scale-95 cursor-pointer shrink-0"
          on:click={() => dispatch('shuffle')}
          title={shuffleTitle}
          aria-label={shuffleTitle}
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

      <slot />
    </div>
  </div>
</div>

<style>
  .banner-img-container {
    -webkit-mask-image: linear-gradient(
      90deg,
      transparent 0%,
      rgba(0, 0, 0, 0.28) 10%,
      rgba(0, 0, 0, 0.85) 24%,
      black 38%
    );
    mask-image: linear-gradient(
      90deg,
      transparent 0%,
      rgba(0, 0, 0, 0.28) 10%,
      rgba(0, 0, 0, 0.85) 24%,
      black 38%
    );
  }

  .banner-image-vignette {
    background:
      linear-gradient(
        90deg,
        #14161b 0%,
        rgba(20, 22, 27, 0.55) 14%,
        transparent 32%
      ),
      linear-gradient(
        180deg,
        rgba(20, 22, 27, 0.28) 0%,
        transparent 18%,
        transparent 82%,
        rgba(20, 22, 27, 0.4) 100%
      );
  }

  .banner-text-scrim {
    background: linear-gradient(
      90deg,
      #14161b 0%,
      rgba(20, 22, 27, 0.94) 36%,
      rgba(20, 22, 27, 0.65) 58%,
      transparent 82%
    );
  }
</style>
