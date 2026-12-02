import { writable } from 'svelte/store'
import { playerStore } from './playerStore'

export interface AmbientColor {
  r: number
  g: number
  b: number
  rgb: string
  glow: string
  soft: string
  isDefault: boolean
}

const DEFAULT_COLOR: AmbientColor = {
  r: 230,
  g: 30,
  b: 56,
  rgb: '230, 30, 56',
  glow: 'rgba(230, 30, 56, 0.35)',
  soft: 'rgba(230, 30, 56, 0.14)',
  isDefault: true,
}

function buildAmbientColor(r: number, g: number, b: number, isDefault = false): AmbientColor {
  const cr = Math.max(0, Math.min(255, Math.round(r)))
  const cg = Math.max(0, Math.min(255, Math.round(g)))
  const cb = Math.max(0, Math.min(255, Math.round(b)))
  return {
    r: cr,
    g: cg,
    b: cb,
    rgb: `${cr}, ${cg}, ${cb}`,
    glow: `rgba(${cr}, ${cg}, ${cb}, 0.38)`,
    soft: `rgba(${cr}, ${cg}, ${cb}, 0.14)`,
    isDefault,
  }
}

function applyRootVariables(c: AmbientColor) {
  if (typeof document === 'undefined') return
  const root = document.documentElement.style
  root.setProperty('--ambient-r', String(c.r))
  root.setProperty('--ambient-g', String(c.g))
  root.setProperty('--ambient-b', String(c.b))
  root.setProperty('--ambient-rgb', c.rgb)
  root.setProperty('--ambient-glow', c.glow)
  root.setProperty('--ambient-soft', c.soft)
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0)
        break
      case gn:
        h = (bn - rn) / d + 2
        break
      case bn:
        h = (rn - gn) / d + 4
        break
    }
    h /= 6
  }
  return [h, s, l]
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255)
    return [v, v, v]
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t
    if (tt < 0) tt += 1
    if (tt > 1) tt -= 1
    if (tt < 1 / 6) return p + (q - p) * 6 * tt
    if (tt < 1 / 2) return q
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6
    return p
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s
  const p = 2 * l - q
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ]
}

function extractColorFromImage(img: HTMLImageElement): AmbientColor | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  const size = 24
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  try {
    ctx.drawImage(img, 0, 0, size, size)
    const { data } = ctx.getImageData(0, 0, size, size)

    let bestScore = -1
    let bestR = DEFAULT_COLOR.r
    let bestG = DEFAULT_COLOR.g
    let bestB = DEFAULT_COLOR.b

    let sumR = 0
    let sumG = 0
    let sumB = 0
    let count = 0

    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3]
      if (a < 128) continue
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]

      const [, sat, lum] = rgbToHsl(r, g, b)
      if (lum < 0.08 || lum > 0.92) continue

      sumR += r
      sumG += g
      sumB += b
      count++

      // Favor saturated mid-luminance tones that create rich dark-mode ambient glow
      const lumWeight = 1 - Math.abs(lum - 0.5) * 1.4
      const score = (sat * 2.2 + 0.15) * Math.max(0.1, lumWeight)
      if (score > bestScore) {
        bestScore = score
        bestR = r
        bestG = g
        bestB = b
      }
    }

    if (bestScore < 0 && count > 0) {
      bestR = sumR / count
      bestG = sumG / count
      bestB = sumB / count
    } else if (bestScore < 0) {
      return null
    }

    // Gently elevate dark/muted tones so ambient glow always reads warmly on #0E0F12
    const [h, s, l] = rgbToHsl(bestR, bestG, bestB)
    const tunedS = Math.min(0.88, Math.max(s, 0.35))
    const tunedL = Math.min(0.62, Math.max(0.38, l))
    const [rOut, gOut, bOut] = hslToRgb(h, tunedS, tunedL)
    return buildAmbientColor(rOut, gOut, bOut, false)
  } catch {
    return null
  }
}

function createAmbientColorStore() {
  const { subscribe, set } = writable<AmbientColor>(DEFAULT_COLOR)
  const cache = new Map<string, AmbientColor>()
  let lastTrackKey = ''
  let activeExtractId = 0

  applyRootVariables(DEFAULT_COLOR)

  function updateForTrack(trackId?: string, thumbnailUrl?: string) {
    if (typeof window === 'undefined') return
    if (!trackId) {
      lastTrackKey = ''
      applyRootVariables(DEFAULT_COLOR)
      set(DEFAULT_COLOR)
      return
    }

    const key = `${trackId}:${thumbnailUrl || ''}`
    if (key === lastTrackKey) return
    lastTrackKey = key

    const cached = cache.get(trackId)
    if (cached) {
      applyRootVariables(cached)
      set(cached)
      return
    }

    const extractId = ++activeExtractId
    const proxiedSrc =
      thumbnailUrl && !thumbnailUrl.startsWith('/api/')
        ? `/api/cover-proxy?cache_id=${encodeURIComponent(trackId)}&url=${encodeURIComponent(thumbnailUrl)}`
        : `/api/cover-proxy?cache_id=${encodeURIComponent(trackId)}`

    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      if (extractId !== activeExtractId) return
      const extracted = extractColorFromImage(img) || DEFAULT_COLOR
      if (cache.size >= 100) {
        const firstKey = cache.keys().next().value
        if (firstKey) cache.delete(firstKey)
      }
      cache.set(trackId, extracted)
      applyRootVariables(extracted)
      set(extracted)
    }
    img.onerror = () => {
      if (extractId !== activeExtractId) return
      applyRootVariables(DEFAULT_COLOR)
      set(DEFAULT_COLOR)
    }
    img.src = proxiedSrc
  }

  playerStore.subscribe(state => {
    updateForTrack(state.currentTrack?.id, state.currentTrack?.thumbnailUrl)
  })

  return {
    subscribe,
    reset: () => {
      applyRootVariables(DEFAULT_COLOR)
      set(DEFAULT_COLOR)
    },
  }
}

export const ambientColorStore = createAmbientColorStore()
