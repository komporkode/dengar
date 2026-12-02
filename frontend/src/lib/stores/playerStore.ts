import { writable, get } from 'svelte/store'
import type { SearchResultItem, StreamResult, PlayMode } from '../types'
import { GetStream, PreloadTrack, RecordPlay, Search, PurgeTrackCache } from '../../../wailsjs/go/main/App'
import { userDataStore } from './userDataStore'
import { queueStore, isAutoplayEnabled } from './queueStore'
import { audioQualityStore, crossfadeDurationStore, showToast } from './settingsStore'
import { equalizerStore } from './equalizerStore'
import { networkStore } from './networkStore'

const STORAGE_VOLUME_KEY = 'dengar_player_volume'
const STORAGE_MUTED_KEY = 'dengar_player_muted'
const STORAGE_SESSION_KEY = 'dengar_session_v1'

function loadSavedVolume(): number {
  if (typeof localStorage === 'undefined') return 0.8
  try {
    const raw = localStorage.getItem(STORAGE_VOLUME_KEY)
    if (raw !== null) {
      const parsed = parseFloat(raw)
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 1) {
        return parsed
      }
    }
  } catch (e) {
    console.warn('Failed to load volume from localStorage:', e)
  }
  return 0.8
}

function loadSavedMuted(): boolean {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(STORAGE_MUTED_KEY) === 'true'
  } catch (e) {
    return false
  }
}

function saveVolumeState(volume: number, isMuted: boolean) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_VOLUME_KEY, volume.toString())
    localStorage.setItem(STORAGE_MUTED_KEY, isMuted.toString())
  } catch (e) {
    console.warn('Failed to save volume to localStorage:', e)
  }
}

interface PlayerState {
  currentTrack: SearchResultItem | null
  streamResult: StreamResult | null
  isPlaying: boolean
  currentTime: number
  duration: number
  volume: number
  isMuted: boolean
  mode: PlayMode
  isLoading: boolean
  error: string | null
  retryCount: number
  autoRetryCountdown: number | null
  autoRetryAction: 'retry' | 'skip' | null
  bufferedTime: number
}

function createPlayerStore() {
  const initialVolume = loadSavedVolume()
  const initialMuted = loadSavedMuted()
  let lastNonZeroVolume = initialVolume > 0 ? initialVolume : 0.8

  const { subscribe, set, update } = writable<PlayerState>({
    currentTrack: null,
    streamResult: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: initialVolume,
    isMuted: initialMuted,
    mode: 'audio',
    isLoading: false,
    error: null,
    retryCount: 0,
    autoRetryCountdown: null,
    autoRetryAction: null,
    bufferedTime: 0,
  })

  let decks: [HTMLAudioElement | null, HTMLAudioElement | null] = [null, null]
  let activeDeck: 0 | 1 = 0
  let loadedTrackIds: [string, string] = ['', '']
  let currentRequestId = 0
  let lastTokenRefresh = 0
  let hasRecordedPlay = false
  let hasRecordedHistory = false
  let recordedTrackId = ''
  let isCrossfading = false
  let crossfadeTimer: any = null
  let standbyReady: { trackId: string; stream: StreamResult; proxiedUrl: string } | null = null
  let preparingTrackId: string | null = null
  let preloadedIds = new Set<string>()
  let sessionRestored = false

  function activeAudio(): HTMLAudioElement | null {
    return decks[activeDeck]
  }

  function standbyDeckIndex(): 0 | 1 {
    return activeDeck === 0 ? 1 : 0
  }

  function standbyAudio(): HTMLAudioElement | null {
    return decks[standbyDeckIndex()]
  }

  function getBufferedEnd(a: HTMLAudioElement): number {
    if (!a || !a.buffered || a.buffered.length === 0) return 0
    const cur = a.currentTime
    for (let i = 0; i < a.buffered.length; i++) {
      const start = a.buffered.start(i)
      const end = a.buffered.end(i)
      if (start <= cur + 0.5 && cur <= end) {
        return end
      }
    }
    try {
      return a.buffered.end(a.buffered.length - 1)
    } catch {
      return 0
    }
  }

  function updateBuffered() {
    const a = activeAudio()
    if (!a) return
    const bufEnd = getBufferedEnd(a)
    const s = get({ subscribe })
    if (Math.abs(bufEnd - s.bufferedTime) > 0.25 || (s.duration > 0 && bufEnd >= s.duration && s.bufferedTime < s.duration)) {
      update(st => ({ ...st, bufferedTime: bufEnd }))
    }
  }

  function hasHealthyBuffer(): boolean {
    const a = activeAudio()
    if (!a) return false
    const s = get({ subscribe })
    if (!s.currentTrack || loadedTrackIds[activeDeck] !== s.currentTrack.id) return false
    const cur = a.currentTime || 0
    const bufEnd = getBufferedEnd(a)
    return (bufEnd > cur + 2) || (a.readyState >= 3)
  }

  function setDeckGainImmediate(deckIdx: 0 | 1, value: number) {
    const gainNode = equalizerStore.getDeckGain(deckIdx)
    const ctx = equalizerStore.getAudioContext()
    if (gainNode && ctx) {
      gainNode.gain.cancelScheduledValues(ctx.currentTime)
      gainNode.gain.setValueAtTime(value, ctx.currentTime)
    }
  }

  function detachDeck(deckIdx: 0 | 1) {
    const el = decks[deckIdx]
    loadedTrackIds[deckIdx] = ''
    if (!el) return
    try {
      el.pause()
      el.removeAttribute('src')
      el.load()
    } catch { }
  }

  function attachDeckListeners(deckIdx: 0 | 1, el: HTMLAudioElement) {
    let stallTimer: any = null

    el.addEventListener('timeupdate', () => {
      if (deckIdx !== activeDeck) return
      onTimeUpdate(el.currentTime, el.duration)
      updateBuffered()

      // For long tracks (>30 mins = 1800s), refresh stream token every 25 minutes
      const s = get({ subscribe })
      if (s.duration > 1800 && el.currentTime - lastTokenRefresh > 1500) {
        lastTokenRefresh = el.currentTime
        checkAndRefreshToken(s.currentTrack, el.currentTime, currentRequestId)
      }
    })

    el.addEventListener('progress', () => {
      if (deckIdx === activeDeck) updateBuffered()
    })
    el.addEventListener('loadeddata', () => {
      if (deckIdx === activeDeck) updateBuffered()
    })
    el.addEventListener('canplaythrough', () => {
      if (deckIdx === activeDeck) updateBuffered()
    })

    el.addEventListener('durationchange', () => {
      if (deckIdx !== activeDeck) return
      if (el.duration && !isNaN(el.duration) && el.duration > 0) {
        update(st => ({ ...st, duration: el.duration }))
        updateBuffered()
      }
    })

    el.addEventListener('ended', () => {
      if (deckIdx !== activeDeck) return
      clearLoadWatchdog()
      onTrackEnded()
    })

    el.addEventListener('error', () => {
      if (deckIdx !== activeDeck) return
      clearLoadWatchdog()
      if (!el.getAttribute('src') || !loadedTrackIds[deckIdx]) {
        return
      }
      const err = el.error
      console.warn('Audio media element error:', err ? `code=${err.code}, msg=${err.message}` : 'unknown')
      handleMediaError()
    })

    el.addEventListener('stalled', () => {
      if (deckIdx !== activeDeck) return
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        if (deckIdx !== activeDeck) return
        const s = get({ subscribe })
        if (s.isPlaying && !el.paused) {
          if (hasHealthyBuffer()) {
            console.log('[Auto-Recovery] Network stalled but buffer is healthy, continuing playback...')
            return
          }
          console.warn('[Auto-Recovery] Audio playback stalled for > 12s, refreshing stream...')
          handleMediaError()
        }
      }, 12000)
    })

    el.addEventListener('waiting', () => {
      if (deckIdx !== activeDeck) return
      update(st => ({ ...st, isLoading: true }))
      startLoadWatchdog()
    })

    el.addEventListener('playing', () => {
      if (deckIdx !== activeDeck) return
      clearTimeout(stallTimer)
      clearLoadWatchdog()
      cancelAutoRetry()
      equalizerStore.resumeContext()
      updateBuffered()
      update(st => ({ ...st, isPlaying: true, isLoading: false, error: null, retryCount: 0 }))
    })

    el.addEventListener('pause', () => {
      if (deckIdx !== activeDeck || isCrossfading) return
      clearLoadWatchdog()
      update(st => ({ ...st, isPlaying: false }))
    })

    el.addEventListener('canplay', () => {
      if (deckIdx !== activeDeck) return
      clearLoadWatchdog()
      equalizerStore.resumeContext()
      updateBuffered()
      update(st => ({ ...st, isLoading: false }))
    })
  }

  function initAudio() {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return
    if (decks[0] && decks[1]) return

    for (const idx of [0, 1] as const) {
      const el = new Audio()
      el.preload = 'auto'
      el.volume = initialVolume
      el.muted = initialMuted
      decks[idx] = el
      try {
        equalizerStore.connectDeck(idx, el)
      } catch (e) {
        console.warn(`Equalizer connect deck ${idx} warning:`, e)
      }
      attachDeckListeners(idx, el)
    }
    setDeckGainImmediate(0, 1)
    setDeckGainImmediate(1, 0)
  }

  let loadWatchdogTimer: any = null
  function startLoadWatchdog() {
    clearTimeout(loadWatchdogTimer)
    loadWatchdogTimer = setTimeout(() => {
      const s = get({ subscribe })
      const a = activeAudio()
      if (s.isLoading && !s.isPlaying && s.currentTrack) {
        if (hasHealthyBuffer()) {
          console.log('[StallWatchdog] Buffer has playable audio, attempting play instead of rotating...')
          a?.play().catch(() => { })
          startLoadWatchdog()
          return
        }
        console.warn('[StallWatchdog] Playback failed to start within 15s, triggering automatic instance rotation...')
        handleMediaError()
      }
    }, 15000)
  }

  function clearLoadWatchdog() {
    clearTimeout(loadWatchdogTimer)
  }

  let crossfadeInTimer: any = null

  function cancelCrossfadeIn() {
    if (crossfadeInTimer) {
      clearInterval(crossfadeInTimer)
      crossfadeInTimer = null
    }
    if (crossfadeTimer) {
      clearTimeout(crossfadeTimer)
      crossfadeTimer = null
    }
    if (isCrossfading) {
      isCrossfading = false
      const outIdx = standbyDeckIndex()
      setDeckGainImmediate(activeDeck, 1)
      setDeckGainImmediate(outIdx, 0)
      detachDeck(outIdx)
    }
  }

  function setAudioSourceAndPlay(streamUrl: string, startTime = 0, autoPlay = true, trackId?: string) {
    const a = activeAudio()
    if (!a) return
    cancelCrossfadeIn()
    cancelVolumeFade()
    setDeckGainImmediate(activeDeck, 1)
    setDeckGainImmediate(standbyDeckIndex(), 0)
    const currentTrackId = trackId || get({ subscribe }).currentTrack?.id || ''
    const proxied = equalizerStore.getProxiedStreamUrl(streamUrl, currentTrackId)
    const currentAttr = a.getAttribute('src')
    loadedTrackIds[activeDeck] = currentTrackId
    if (a.src !== proxied && currentAttr !== proxied) {
      a.src = proxied
    }
    a.currentTime = startTime
    applyVolumeToAudio()
    equalizerStore.resumeContext()
    if (autoPlay) {
      startLoadWatchdog()
      a.play().then(() => {
        applyCrossfadeIn()
      }).catch(e => {
        // AbortError or NotAllowedError are normal browser lifecycle events when loading new sources
        if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) {
          console.log(`[AudioPlayback] play() paused/aborted (${e.name}):`, e.message)
          return
        }
        console.warn('Audio play error, attempting recovery:', e)
        handleMediaError()
      })
    }
  }

  function applyCrossfadeIn() {
    if (crossfadeInTimer) {
      clearInterval(crossfadeInTimer)
      crossfadeInTimer = null
    }
    const crossfadeSec = get(crossfadeDurationStore)
    const s = get({ subscribe })
    const a = activeAudio()
    const targetVol = s.isMuted ? 0 : s.volume
    if (!a || crossfadeSec <= 0 || targetVol <= 0) {
      if (a) {
        a.volume = targetVol
        a.muted = s.isMuted
      }
      return
    }

    a.volume = 0
    const durationMs = Math.min(crossfadeSec, 3) * 1000
    const steps = 20
    const stepInterval = Math.max(20, Math.floor(durationMs / steps))
    let currentStep = 0

    crossfadeInTimer = setInterval(() => {
      currentStep++
      const progress = currentStep / steps
      const curAudio = activeAudio()
      if (curAudio) {
        curAudio.volume = Math.min(targetVol, targetVol * progress)
      }
      if (currentStep >= steps) {
        if (crossfadeInTimer) {
          clearInterval(crossfadeInTimer)
          crossfadeInTimer = null
        }
        if (curAudio) {
          curAudio.volume = targetVol
        }
      }
    }, stepInterval)
  }

  function triggerAdaptivePreload() {
    const quality = get(audioQualityStore) || 'saver'
    const preloadCount = quality === 'high' ? 2 : 1
    const upcoming = queueStore.peekUpcoming(preloadCount)
    if (upcoming.length === 0) return

    if (preloadedIds.size > 50) {
      preloadedIds.clear()
    }

    // Adaptive disk cache preload (HQ: 2 tracks, ECO: 1 track)
    for (const track of upcoming) {
      if (track?.id && !preloadedIds.has(track.id)) {
        preloadedIds.add(track.id)
        PreloadTrack(track.id, quality).catch(() => { })
      }
    }

    // Prepare immediate next track URL into standby deck metadata for zero-latency crossfade/gapless
    const nextTrack = upcoming[0]
    if (nextTrack && standbyReady?.trackId !== nextTrack.id && preparingTrackId !== nextTrack.id) {
      preparingTrackId = nextTrack.id
      GetStream(nextTrack.id, false, quality)
        .then(stream => {
          const url = stream?.audioUrl || stream?.videoUrl
          if (url && preparingTrackId === nextTrack.id) {
            standbyReady = {
              trackId: nextTrack.id,
              stream,
              proxiedUrl: equalizerStore.getProxiedStreamUrl(url, nextTrack.id),
            }
            // Pre-buffer into standby audio element if not currently crossfading
            const sb = standbyAudio()
            if (sb && !isCrossfading && loadedTrackIds[standbyDeckIndex()] !== nextTrack.id) {
              setDeckGainImmediate(standbyDeckIndex(), 0)
              loadedTrackIds[standbyDeckIndex()] = nextTrack.id
              sb.src = standbyReady.proxiedUrl
              sb.load()
            }
          }
        })
        .catch(() => { })
        .finally(() => {
          if (preparingTrackId === nextTrack.id) {
            preparingTrackId = null
          }
        })
    }
  }

  function swapToPreparedNextTrack(track: SearchResultItem, prepared: { trackId: string; stream: StreamResult; proxiedUrl: string }, crossfadeSec: number) {
    const outIdx = activeDeck
    const inIdx = standbyDeckIndex()
    const outAudio = decks[outIdx]
    const inAudio = decks[inIdx]
    if (!inAudio) {
      playTrack(track, undefined, true)
      return
    }

    const s = get({ subscribe })
    const masterVol = s.isMuted ? 0 : s.volume
    inAudio.volume = masterVol
    inAudio.muted = s.isMuted
    if (inAudio.getAttribute('src') !== prepared.proxiedUrl && inAudio.src !== prepared.proxiedUrl) {
      inAudio.src = prepared.proxiedUrl
    }
    loadedTrackIds[inIdx] = track.id
    inAudio.currentTime = 0

    const inGain = equalizerStore.getDeckGain(inIdx)
    const outGain = equalizerStore.getDeckGain(outIdx)
    const ctx = equalizerStore.getAudioContext()

    const useCrossfade = crossfadeSec > 0 && outAudio && !outAudio.paused
    if (useCrossfade && inGain && outGain && ctx) {
      isCrossfading = true
      const now = ctx.currentTime
      outGain.gain.cancelScheduledValues(now)
      outGain.gain.setValueAtTime(outGain.gain.value || 1, now)
      outGain.gain.linearRampToValueAtTime(0, now + crossfadeSec)

      inGain.gain.cancelScheduledValues(now)
      inGain.gain.setValueAtTime(0, now)
      inGain.gain.linearRampToValueAtTime(1, now + crossfadeSec)
    } else {
      setDeckGainImmediate(inIdx, 1)
      setDeckGainImmediate(outIdx, 0)
    }

    // Flip active deck immediately so UI reflects the incoming track cleanly
    activeDeck = inIdx
    standbyReady = null
    lastTokenRefresh = 0
    hasRecordedPlay = false
    hasRecordedHistory = false
    recordedTrackId = track.id

    update(st => ({
      ...st,
      currentTrack: track,
      streamResult: prepared.stream,
      duration: prepared.stream.duration || track.duration || 0,
      currentTime: 0,
      bufferedTime: 0,
      isPlaying: true,
      isLoading: false,
      error: null,
      retryCount: 0,
    }))

    equalizerStore.resumeContext()
    inAudio.play().catch(e => {
      if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return
      console.warn('Dual-deck standby play failed, falling back to full resolve:', e)
      isCrossfading = false
      playTrack(track, undefined, true)
    })

    if (useCrossfade) {
      clearTimeout(crossfadeTimer)
      crossfadeTimer = setTimeout(() => {
        isCrossfading = false
        detachDeck(outIdx)
      }, crossfadeSec * 1000 + 80)
    } else {
      detachDeck(outIdx)
    }
  }

  // Initialize singleton dual-deck audio instances in browser environment
  initAudio()

  // Auto-recovery when device reconnects to internet
  networkStore.onReconnect(() => {
    const s = get({ subscribe })
    if (s.currentTrack && s.error && s.error.includes('Koneksi internet')) {
      console.log('[Auto-Recovery] Network restored! Resuming track:', s.currentTrack.title)
      retryWithDifferentSource()
    }
  })

  function applyVolumeToAudio() {
    const s = get({ subscribe })
    for (const el of decks) {
      if (el) {
        el.volume = s.volume
        el.muted = s.isMuted
      }
    }
  }

  function bindAudio(_audio: HTMLAudioElement | null) {
    // Deprecated: Audio lifecycle is managed directly by playerStore dual-deck singleton
  }

  function bindVideo(_video: HTMLVideoElement | null) {
    // Pure audio mode - video no-op for backward compatibility
  }

  function bindMedia(_audio: HTMLAudioElement | null, _video: HTMLVideoElement | null) {
    // Deprecated: Audio lifecycle is managed directly by playerStore dual-deck singleton
  }

  function getActiveMedia(): HTMLMediaElement | null {
    return activeAudio()
  }

  function getExactCurrentTime(): number {
    const a = activeAudio()
    if (a && !isNaN(a.currentTime)) {
      return a.currentTime
    }
    return get({ subscribe }).currentTime
  }

  async function playTrack(track: SearchResultItem, modeOverride?: PlayMode, forceRestart = false) {
    initAudio()
    equalizerStore.resumeContext()
    const s = get({ subscribe })
    const activeMode = modeOverride || s.mode
    const isOnline = get(networkStore).isOnline

    // Replay check for the exact same track (repeat-one or re-clicking current song)
    const a = activeAudio()
    if (!forceRestart && s.currentTrack?.id === track.id && s.streamResult && loadedTrackIds[activeDeck] === track.id && a) {
      const alreadyReady = a.readyState >= 3
      update(st => ({
        ...st,
        currentTime: 0,
        isLoading: !alreadyReady,
        error: null,
        mode: activeMode,
      }))
      a.currentTime = 0
      a.play().then(() => {
        update(st => ({ ...st, isPlaying: true, isLoading: false, error: null }))
      }).catch(e => {
        if (e && (e.name === 'AbortError' || e.name === 'NotAllowedError')) return
        console.warn('Replay error:', e)
        handleMediaError()
      })
      return
    }

    cancelAutoRetry()
    cancelCrossfadeIn()
    cancelVolumeFade()
    clearLoadWatchdog()

    standbyReady = null
    preparingTrackId = null
    detachDeck(0)
    detachDeck(1)
    setDeckGainImmediate(activeDeck, 1)
    setDeckGainImmediate(standbyDeckIndex(), 0)

    const requestId = ++currentRequestId
    lastTokenRefresh = 0
    hasRecordedPlay = false
    hasRecordedHistory = false
    recordedTrackId = track.id
    update(st => ({
      ...st,
      currentTrack: track,
      streamResult: null,
      isPlaying: false,
      currentTime: 0,
      duration: track.duration || 0,
      isLoading: true,
      error: null,
      mode: activeMode,
      retryCount: 0,
      autoRetryCountdown: null,
      autoRetryAction: null,
      bufferedTime: 0,
    }))

    try {
      let stream: StreamResult
      const currentQuality = get(audioQualityStore) || 'saver'
      try {
        stream = await GetStream(track.id, false, currentQuality)
      } catch (firstErr) {
        if (!isOnline) {
          update(st => ({
            ...st,
            isLoading: false,
            isPlaying: false,
            error: 'Lagu belum tersedia di cache offline. Sambungkan internet untuk memutar.',
          }))
          showToast('Lagu belum tersedia di cache offline. Sambungkan internet untuk memutar.')
          return
        }
        console.warn('Initial stream resolution failed, attempting with rotated instance...', firstErr)
        stream = await GetStream(track.id, true, currentQuality)
      }

      if (requestId !== currentRequestId) {
        // Obsolete request, ignore
        return
      }
      const streamUrl = stream.audioUrl || stream.videoUrl
      if (!streamUrl) {
        throw new Error('Tidak ada stream audio/video yang valid')
      }

      update(st => ({
        ...st,
        streamResult: stream,
        duration: stream.duration || track.duration || 0,
        currentTime: 0,
        isLoading: true,
        isPlaying: false,
        error: null,
      }))

      if (activeAudio()) {
        setAudioSourceAndPlay(streamUrl, 0, true, track.id)
      }
    } catch (e: any) {
      if (requestId !== currentRequestId) return
      console.error('Failed to resolve stream:', e)
      handleMediaError()
    }
  }

  let autoRetryTimer: any = null
  let countdownInterval: any = null

  function cancelAutoRetry() {
    if (autoRetryTimer) {
      clearTimeout(autoRetryTimer)
      autoRetryTimer = null
    }
    if (countdownInterval) {
      clearInterval(countdownInterval)
      countdownInterval = null
    }
    update(st => ({
      ...st,
      autoRetryCountdown: null,
      autoRetryAction: null,
    }))
  }

  function scheduleAutoRetry(action: 'retry' | 'skip', seconds = 2) {
    cancelAutoRetry()
    const s = get({ subscribe })
    if (!s.currentTrack) return

    let remaining = seconds
    update(st => ({
      ...st,
      isLoading: true,
      isPlaying: false,
      autoRetryCountdown: remaining,
      autoRetryAction: action,
      error: action === 'retry'
        ? `Gagal memutar audio dari server saat ini (${st.retryCount + 1}/3)`
        : 'Semua server gagal memutar lagu ini',
    }))

    countdownInterval = setInterval(() => {
      remaining -= 1
      if (remaining > 0) {
        update(st => ({ ...st, autoRetryCountdown: remaining }))
      } else {
        if (countdownInterval) {
          clearInterval(countdownInterval)
          countdownInterval = null
        }
      }
    }, 1000)

    autoRetryTimer = setTimeout(async () => {
      cancelAutoRetry()
      const currentState = get({ subscribe })
      if (!currentState.currentTrack) return

      if (action === 'retry') {
        await executeRetry()
      } else if (action === 'skip') {
        if (hasHealthyBuffer()) {
          console.log('[Auto-Recovery] Preserving healthy buffer, continuing playback instead of skipping')
          activeAudio()?.play().catch(() => { })
          return
        }
        showToast('Lagu tidak tersedia di server, memutar lagu berikutnya...')
        playNext()
      }
    }, seconds * 1000)
  }

  async function executeRetry() {
    const s = get({ subscribe })
    if (!s.currentTrack) return

    const targetTrack = s.currentTrack
    const requestId = ++currentRequestId
    const nextRetry = s.retryCount + 1
    const savedTime = s.currentTime

    update(st => ({
      ...st,
      isLoading: true,
      isPlaying: false,
      retryCount: nextRetry,
      error: null,
    }))

    try {
      const currentQuality = get(audioQualityStore) || 'saver'
      console.log(`[Auto-Recovery] Rotating instance for track ${targetTrack.id} (attempt ${nextRetry}/3)...`)
      const freshStream = await GetStream(targetTrack.id, true, currentQuality)
      if (requestId !== currentRequestId || get({ subscribe }).currentTrack?.id !== targetTrack.id) {
        return
      }
      const streamUrl = freshStream.audioUrl || freshStream.videoUrl
      if (!streamUrl) throw new Error('Tidak ada stream audio yang valid')

      update(st => ({
        ...st,
        streamResult: freshStream,
        duration: freshStream.duration || targetTrack.duration || 0,
        isLoading: true,
        isPlaying: false,
        error: null,
      }))

      if (activeAudio()) {
        setAudioSourceAndPlay(streamUrl, savedTime, true, targetTrack.id)
      }
    } catch (err: any) {
      if (requestId !== currentRequestId || get({ subscribe }).currentTrack?.id !== targetTrack.id) {
        return
      }
      console.error('[Auto-Recovery] Retry failed:', err)
      if (nextRetry >= 3) {
        console.warn('[Auto-Recovery] Max retries reached, scheduling auto-skip...')
        scheduleAutoRetry('skip', 3)
      } else {
        scheduleAutoRetry('retry', 3)
      }
    }
  }

  async function handleMediaError() {
    initAudio()
    const s = get({ subscribe })

    // If buffer still has playable audio, suppress error and continue playing
    if (hasHealthyBuffer()) {
      console.log('[Auto-Recovery] Error event suppressed because buffer has playable audio')
      activeAudio()?.play().catch(() => { })
      return
    }

    // Only purge disk cache if audio genuinely suffered a decoding error (corrupt file data)
    const curAudio = activeAudio()
    if (s.currentTrack && curAudio?.error) {
      const code = curAudio.error.code
      if (code === 3 /* MEDIA_ERR_DECODE */) {
        console.warn(`[Auto-Recovery] Decoding error (${code}) on ${s.currentTrack.id}, purging corrupt cache`)
        PurgeTrackCache(s.currentTrack.id).catch(() => { })
      }
    }

    if (!get(networkStore).isOnline) {
      console.warn('[Player] Media error while offline, waiting for connection...')
      cancelAutoRetry()
      update(st => ({
        ...st,
        isLoading: false,
        isPlaying: false,
        error: 'Koneksi internet terputus. Pemutaran akan dilanjutkan otomatis saat kembali online.',
      }))
      return
    }

    if (!s.currentTrack) {
      cancelAutoRetry()
      return
    }

    if (s.retryCount >= 3) {
      console.warn(`[Auto-Recovery] Retries exhausted (${s.retryCount}/3) for track ${s.currentTrack.id}. Scheduling auto-skip...`)
      scheduleAutoRetry('skip', 3)
      return
    }

    console.warn(`[Auto-Recovery] Stream error on track ${s.currentTrack.id}, scheduling auto-retry (${s.retryCount + 1}/3) in 2s...`)
    scheduleAutoRetry('retry', 2)
  }

  async function retryWithDifferentSource() {
    cancelAutoRetry()
    const s = get({ subscribe })
    if (!s.currentTrack) return
    const targetTrack = s.currentTrack
    const requestId = ++currentRequestId
    console.log(`[Manual-Retry] User requested new streaming source for: ${targetTrack.title}`)
    update(st => ({
      ...st,
      retryCount: 0,
      isLoading: true,
      isPlaying: false,
      error: null,
    }))
    try {
      const currentQuality = get(audioQualityStore) || 'saver'
      const freshStream = await GetStream(targetTrack.id, true, currentQuality)
      if (requestId !== currentRequestId || get({ subscribe }).currentTrack?.id !== targetTrack.id) {
        return
      }
      const streamUrl = freshStream.audioUrl || freshStream.videoUrl
      if (!streamUrl) throw new Error('Tidak ada stream audio yang valid')

      update(st => ({
        ...st,
        streamResult: freshStream,
        duration: freshStream.duration || targetTrack.duration || 0,
        isLoading: true,
        isPlaying: false,
        error: null,
      }))

      if (activeAudio()) {
        setAudioSourceAndPlay(streamUrl, s.currentTime || 0, true, targetTrack.id)
      }
    } catch (err: any) {
      if (requestId !== currentRequestId || get({ subscribe }).currentTrack?.id !== targetTrack.id) {
        return
      }
      console.error('Manual retry failed:', err)
      scheduleAutoRetry('skip', 3)
    }
  }

  function clearError() {
    cancelAutoRetry()
    update(st => ({ ...st, error: null }))
  }

  async function checkAndRefreshToken(track: SearchResultItem | null, currentTime: number, reqId: number) {
    if (!track) return
    try {
      console.log(`[TokenRenewal] Refreshing streaming token for long track (${Math.round(currentTime / 60)}m)...`)
      const currentQuality = get(audioQualityStore) || 'saver'
      const fresh = await GetStream(track.id, false, currentQuality)
      if (reqId !== currentRequestId || get({ subscribe }).currentTrack?.id !== track.id) {
        return
      }
      const streamUrl = fresh.audioUrl || fresh.videoUrl
      const curAudio = activeAudio()
      if (streamUrl && curAudio) {
        const proxied = equalizerStore.getProxiedStreamUrl(streamUrl, track.id)
        if (curAudio.src !== proxied) {
          const wasPaused = curAudio.paused
          const latestTime = curAudio.currentTime || currentTime
          loadedTrackIds[activeDeck] = track.id
          curAudio.src = proxied
          curAudio.currentTime = latestTime
          if (!wasPaused) {
            curAudio.play().catch(console.warn)
          }
        }
      }
    } catch (e) {
      console.warn('[TokenRenewal] Failed to refresh token in background:', e)
    }
  }

  function play() {
    const s = get({ subscribe })
    if (!s.currentTrack) {
      togglePlay()
      return
    }
    initAudio()
    if (loadedTrackIds[activeDeck] !== s.currentTrack.id) {
      playTrack(s.currentTrack, undefined, true)
      return
    }
    const a = activeAudio()
    if (!a) return
    if (a.paused) {
      equalizerStore.resumeContext()
      a.play().then(() => {
        update(st => ({ ...st, isPlaying: true }))
      }).catch(console.error)
    }
  }

  function togglePlay() {
    const s = get({ subscribe })
    if (!s.currentTrack) {
      // If there are tracks in queue, start playing from the queue
      const q = get(queueStore)
      if (q.items.length > 0) {
        const nextTrack = queueStore.jumpToIndex(Math.max(0, q.currentIndex)) || q.items[0]
        if (nextTrack) {
          playTrack(nextTrack, undefined, true)
          return
        }
      }
      return
    }

    initAudio()
    // After session restore, the track is displayed at 00:00 paused without a loaded stream yet
    if (loadedTrackIds[activeDeck] !== s.currentTrack.id) {
      playTrack(s.currentTrack, undefined, true)
      return
    }
    const a = activeAudio()
    if (!a) return

    if (a.paused) {
      equalizerStore.resumeContext()
      a.play().then(() => {
        update(st => ({ ...st, isPlaying: true }))
      }).catch(console.error)
    } else {
      a.pause()
      update(st => ({ ...st, isPlaying: false }))
    }
  }

  function pause() {
    initAudio()
    const a = activeAudio()
    if (a && !a.paused) {
      a.pause()
      update(st => ({ ...st, isPlaying: false }))
    }
  }

  let activeFadeInterval: any = null

  function fadeVolumeToZero(durationMs: number = 5000, onComplete?: () => void) {
    if (activeFadeInterval) {
      clearInterval(activeFadeInterval)
      activeFadeInterval = null
    }
    const a = activeAudio()
    if (!a) {
      if (onComplete) onComplete()
      return
    }
    const startVol = a.volume
    const steps = 25
    const stepInterval = Math.max(20, Math.floor(durationMs / steps))
    let currentStep = 0

    activeFadeInterval = setInterval(() => {
      currentStep++
      const progress = currentStep / steps
      const newVol = Math.max(0, startVol * (1 - progress))
      const cur = activeAudio()
      if (cur) {
        cur.volume = newVol
      }
      if (currentStep >= steps) {
        clearInterval(activeFadeInterval)
        activeFadeInterval = null
        if (onComplete) onComplete()
        const restoreAudio = activeAudio()
        if (restoreAudio) {
          restoreAudio.volume = startVol
        }
      }
    }, stepInterval)
  }

  function cancelVolumeFade() {
    if (activeFadeInterval) {
      clearInterval(activeFadeInterval)
      activeFadeInterval = null
      applyVolumeToAudio()
    }
  }

  function seek(time: number) {
    const s = get({ subscribe })
    if (!s.currentTrack) return
    initAudio()
    const a = activeAudio()
    if (a && loadedTrackIds[activeDeck] === s.currentTrack.id) {
      try {
        a.currentTime = time
      } catch (e) {
        console.warn('Seek error:', e)
      }
    }
    update(st => ({ ...st, currentTime: time }))
  }

  function setVolume(v: number) {
    initAudio()
    cancelCrossfadeIn()
    cancelVolumeFade()
    const vol = Math.max(0, Math.min(1, Math.round(v * 100) / 100))
    const isMuted = vol === 0
    if (vol > 0) {
      lastNonZeroVolume = vol
    }
    update(st => {
      saveVolumeState(vol, isMuted)
      return { ...st, volume: vol, isMuted }
    })
    applyVolumeToAudio()
  }

  function adjustVolume(delta: number) {
    const s = get({ subscribe })
    if (s.isMuted && delta > 0) {
      setVolume(Math.min(1, (lastNonZeroVolume || 0.5) + delta))
      return
    }
    const target = Math.max(0, Math.min(1, Math.round((s.volume + delta) * 100) / 100))
    setVolume(target)
  }

  function toggleMute() {
    initAudio()
    cancelCrossfadeIn()
    cancelVolumeFade()
    update(st => {
      const nextMuted = !st.isMuted
      let nextVol = st.volume
      if (!nextMuted && nextVol === 0) {
        nextVol = lastNonZeroVolume > 0 ? lastNonZeroVolume : 0.5
      }
      saveVolumeState(nextVol, nextMuted)
      for (const el of decks) {
        if (el) {
          el.muted = nextMuted
          el.volume = nextVol
        }
      }
      return { ...st, isMuted: nextMuted, volume: nextVol }
    })
  }

  function toggleMode() {
    // Pure audio mode - kept for backward compatibility
  }

  function onTimeUpdate(currentTime: number, duration: number) {
    if (!hasRecordedHistory && currentTime >= 5) {
      const s = get({ subscribe })
      if (s.currentTrack && s.currentTrack.id === recordedTrackId) {
        hasRecordedHistory = true
        userDataStore.recordHistory(s.currentTrack)
      }
    }

    if (!hasRecordedPlay && currentTime >= 20) {
      const s = get({ subscribe })
      if (s.currentTrack && s.currentTrack.id === recordedTrackId) {
        hasRecordedPlay = true
        RecordPlay(s.currentTrack).catch(console.error)
      }
    }

    // Adaptive disk cache preload + standby stream preparation when <= 18s remaining
    if (duration > 20 && duration - currentTime <= 18) {
      triggerAdaptivePreload()
    }

    // True overlap Dual-Deck crossfade when nearing track end
    const crossfadeSec = get(crossfadeDurationStore)
    const q = get(queueStore)
    if (
      crossfadeSec > 0 &&
      !isCrossfading &&
      q.repeatMode !== 'one' &&
      duration > crossfadeSec + 4 &&
      duration - currentTime <= crossfadeSec &&
      standbyReady
    ) {
      const prepared = standbyReady
      const nextTrack = queueStore.next(false)
      if (nextTrack && nextTrack.id === prepared.trackId) {
        swapToPreparedNextTrack(nextTrack, prepared, crossfadeSec)
        return
      }
    }

    update(st => ({
      ...st,
      currentTime,
      duration: duration || st.duration,
    }))
  }

  function onTrackEnded() {
    const s = get({ subscribe })
    const q = get(queueStore)

    if (!hasRecordedHistory && s.currentTrack && s.currentTrack.id === recordedTrackId) {
      hasRecordedHistory = true
      userDataStore.recordHistory(s.currentTrack)
    }

    if (!hasRecordedPlay && s.currentTrack && s.currentTrack.id === recordedTrackId) {
      hasRecordedPlay = true
      RecordPlay(s.currentTrack).catch(console.error)
    }

    // Repeat one mode: loop same track immediately
    if (q.repeatMode === 'one' && s.currentTrack) {
      const media = getActiveMedia()
      if (media) {
        media.currentTime = 0
        media.play().catch(console.error)
      }
      update(st => ({ ...st, isPlaying: true, currentTime: 0 }))
      return
    }

    const nextTrack = queueStore.next(false)
    if (nextTrack) {
      if (standbyReady && standbyReady.trackId === nextTrack.id) {
        swapToPreparedNextTrack(nextTrack, standbyReady, 0)
      } else {
        playTrack(nextTrack, undefined, true)
      }
    } else {
      if (get(isAutoplayEnabled) && s.currentTrack) {
        triggerAutoplayNext(s.currentTrack)
      } else {
        update(st => ({ ...st, isPlaying: false, currentTime: 0 }))
      }
    }
  }

  async function triggerAutoplayNext(current: SearchResultItem) {
    update(st => ({ ...st, isLoading: true }))
    try {
      // YouTube-style dynamic Up Next recommendations based on artist / title
      const query = current.uploaderName ? `${current.uploaderName} music` : current.title
      const res = await Search(query, 'music_songs')
      if (res && res.items && res.items.length > 0) {
        // Exclude current track from newly queued items
        const candidates = res.items.filter(it => it.id !== current.id)
        if (candidates.length > 0) {
          // Push top 6 related tracks into the queue
          for (let i = 0; i < Math.min(6, candidates.length); i++) {
            queueStore.addToQueue(candidates[i])
          }
          const nextTrack = queueStore.next(false)
          if (nextTrack) {
            playTrack(nextTrack, undefined, true)
            return
          }
        }
      }
    } catch (e) {
      console.warn('Autoplay failed to fetch next recommendations:', e)
    }
    update(st => ({ ...st, isPlaying: false, currentTime: 0, isLoading: false }))
  }

  function playNext() {
    cancelAutoRetry()
    const s = get({ subscribe })
    if (!s.currentTrack) return
    // When manually clicking next, advance forward even if repeat one is set
    const nextTrack = queueStore.next(true)
    if (nextTrack) {
      playTrack(nextTrack, undefined, true)
    } else {
      if (get(isAutoplayEnabled) && s.currentTrack) {
        triggerAutoplayNext(s.currentTrack)
      }
    }
  }

  function playPrev() {
    cancelAutoRetry()
    const s = get({ subscribe })
    if (!s.currentTrack) return
    const prevTrack = queueStore.prev()
    if (prevTrack) {
      playTrack(prevTrack, undefined, true)
    } else {
      seek(0)
    }
  }

  // Hot-swap stream when user switches audio quality in settings
  let activeQuality = get(audioQualityStore)
  audioQualityStore.subscribe(async (newQuality) => {
    if (newQuality === activeQuality) return
    activeQuality = newQuality
    standbyReady = null
    preparingTrackId = null

    const s = get({ subscribe })
    const a = activeAudio()
    if (s.currentTrack && a && s.streamResult && loadedTrackIds[activeDeck] === s.currentTrack.id) {
      const targetTrackId = s.currentTrack.id
      const reqId = currentRequestId
      console.log(`[AudioQuality] Hot-swapping stream quality to "${newQuality}" for track ${targetTrackId}...`)
      const savedTime = a.currentTime
      const wasPlaying = !a.paused
      try {
        const freshStream = await GetStream(targetTrackId, true, newQuality)
        if (reqId !== currentRequestId || get({ subscribe }).currentTrack?.id !== targetTrackId) {
          return
        }
        const streamUrl = freshStream.audioUrl || freshStream.videoUrl
        const curAudio = activeAudio()
        if (streamUrl && curAudio) {
          const proxied = equalizerStore.getProxiedStreamUrl(streamUrl, targetTrackId)
          loadedTrackIds[activeDeck] = targetTrackId
          curAudio.src = proxied
          curAudio.currentTime = curAudio.currentTime || savedTime
          if (wasPlaying) {
            curAudio.play().catch(e => console.warn('Hot-swap playback resume error:', e))
          }
          update(st => ({
            ...st,
            streamResult: freshStream,
          }))
        }
      } catch (e) {
        console.warn('[AudioQuality] Failed to hot-swap quality on active track:', e)
      }
    }
  })

  // Session Persistence: save queue + last track at 00:00 (debounced 400ms)
  let sessionSaveTimer: any = null
  function scheduleSessionSave() {
    if (typeof localStorage === 'undefined' || !sessionRestored) return
    clearTimeout(sessionSaveTimer)
    sessionSaveTimer = setTimeout(() => {
      try {
        const p = get({ subscribe })
        const q = get(queueStore)
        const payload = {
          currentTrack: p.currentTrack,
          items: q.items.slice(0, 200),
          currentIndex: q.currentIndex,
          repeatMode: q.repeatMode,
          isShuffle: q.isShuffle,
        }
        localStorage.setItem(STORAGE_SESSION_KEY, JSON.stringify(payload))
      } catch (e) {
        console.warn('Failed to persist session:', e)
      }
    }, 400)
  }

  subscribe(() => scheduleSessionSave())
  queueStore.subscribe(() => scheduleSessionSave())

  function restoreSession() {
    if (sessionRestored) return
    sessionRestored = true
    if (typeof localStorage === 'undefined') return
    try {
      const raw = localStorage.getItem(STORAGE_SESSION_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') return

      if (Array.isArray(parsed.items)) {
        queueStore.restoreState({
          items: parsed.items,
          currentIndex: typeof parsed.currentIndex === 'number' ? parsed.currentIndex : 0,
          repeatMode: parsed.repeatMode || 'off',
          isShuffle: Boolean(parsed.isShuffle),
        })
      }

      if (parsed.currentTrack && parsed.currentTrack.id) {
        const track = parsed.currentTrack as SearchResultItem
        update(st => ({
          ...st,
          currentTrack: track,
          streamResult: null,
          currentTime: 0,
          duration: track.duration || 0,
          isPlaying: false,
          isLoading: false,
          error: null,
          bufferedTime: 0,
        }))
      }
    } catch (e) {
      console.warn('Failed to restore playback session:', e)
    }
  }

  return {
    subscribe,
    bindMedia,
    bindAudio,
    bindVideo,
    playTrack,
    play,
    togglePlay,
    pause,
    fadeVolumeToZero,
    cancelVolumeFade,
    seek,
    setVolume,
    adjustVolume,
    toggleMute,
    toggleMode,
    onTimeUpdate,
    onTrackEnded,
    handleMediaError,
    retryWithDifferentSource,
    cancelAutoRetry,
    clearError,
    playNext,
    playPrev,
    getExactCurrentTime,
    restoreSession,
  }
}

export const playerStore = createPlayerStore()
