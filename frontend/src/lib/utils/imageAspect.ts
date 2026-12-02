export type CoverOrientation = 'landscape' | 'square' | 'portrait'

export interface CoverPresentation {
  orientation: CoverOrientation
  aspectRatio: number
  zoomScale: number
}

const analysisCache = new Map<string, CoverPresentation>()
const tintCache = new Map<string, string>()

export function extractCoverTintRgb(
  trackId?: string | null,
  thumbnailUrl?: string | null
): Promise<string> {
  const fallback = '230, 30, 56'
  if (typeof window === 'undefined' || !trackId || !thumbnailUrl) {
    return Promise.resolve(fallback)
  }

  const cacheKey = `${trackId}:${thumbnailUrl}`
  const cached = tintCache.get(cacheKey)
  if (cached) return Promise.resolve(cached)

  const proxiedSrc =
    !thumbnailUrl.startsWith('/api/')
      ? `/api/cover-proxy?cache_id=${encodeURIComponent(trackId)}&url=${encodeURIComponent(thumbnailUrl)}`
      : thumbnailUrl

  return new Promise(resolve => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const size = 16
        const canvas = document.createElement('canvas')
        canvas.width = size
        canvas.height = size
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) {
          resolve(fallback)
          return
        }
        ctx.drawImage(img, 0, 0, size, size)
        const { data } = ctx.getImageData(0, 0, size, size)

        let satR = 0
        let satG = 0
        let satB = 0
        let satCount = 0
        let allR = 0
        let allG = 0
        let allB = 0
        let allCount = 0

        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue
          const r = data[i]
          const g = data[i + 1]
          const b = data[i + 2]
          const maxC = Math.max(r, g, b)
          const minC = Math.min(r, g, b)
          allR += r
          allG += g
          allB += b
          allCount++

          if (maxC >= 25 && minC <= 235 && maxC - minC >= 24) {
            satR += r
            satG += g
            satB += b
            satCount++
          }
        }

        let rOut = 230
        let gOut = 30
        let bOut = 56
        if (satCount > 0) {
          rOut = Math.round(satR / satCount)
          gOut = Math.round(satG / satCount)
          bOut = Math.round(satB / satCount)
        } else if (allCount > 0) {
          rOut = Math.round(allR / allCount)
          gOut = Math.round(allG / allCount)
          bOut = Math.round(allB / allCount)
        }

        // Gently boost dark tones so tint stays visible on matte #14161B
        const maxVal = Math.max(rOut, gOut, bOut)
        if (maxVal > 0 && maxVal < 110) {
          const boost = 110 / maxVal
          rOut = Math.min(255, Math.round(rOut * boost))
          gOut = Math.min(255, Math.round(gOut * boost))
          bOut = Math.min(255, Math.round(bOut * boost))
        }

        const rgb = `${rOut}, ${gOut}, ${bOut}`
        if (tintCache.size >= 100) {
          const firstKey = tintCache.keys().next().value
          if (firstKey) tintCache.delete(firstKey)
        }
        tintCache.set(cacheKey, rgb)
        resolve(rgb)
      } catch {
        resolve(fallback)
      }
    }
    img.onerror = () => resolve(fallback)
    img.src = proxiedSrc
  })
}

export function isLikelyLandscapeUrl(url?: string | null): boolean {
  if (!url) return false
  return /i\.ytimg\.com\/vi|img\.youtube\.com\/vi/i.test(url)
}

export function isLandscapeDimensions(width: number, height: number): boolean {
  if (!width || !height) return false
  return width / height > 1.18
}

export function isYouTubeLetterboxThumbnail(url?: string | null, width = 0, height = 0): boolean {
  if (!url || !width || !height) return false
  if (!/\/(?:hqdefault|sddefault|0)\.jpg/i.test(url)) return false
  const ratio = width / height
  return ratio > 1.25 && ratio < 1.45
}

export function getInitialCoverPresentation(url?: string | null, uploaderName?: string | null): CoverPresentation {
  if ((uploaderName && /-\s*topic\s*$/i.test(uploaderName)) || !isLikelyLandscapeUrl(url)) {
    return { orientation: 'square', aspectRatio: 1, zoomScale: 1 }
  }
  return { orientation: 'landscape', aspectRatio: 16 / 9, zoomScale: 1 }
}

function colorSaturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max === 0) return 0
  return (max - min) / max
}

function classifyAspect(aspect: number): { orientation: CoverOrientation; aspectRatio: number } {
  if (aspect >= 1.22) {
    const snapped = aspect >= 1.65 && aspect <= 1.85 ? 16 / 9 : Math.min(1.85, Math.max(1.33, aspect))
    return { orientation: 'landscape', aspectRatio: snapped }
  }
  if (aspect <= 0.85) {
    return { orientation: 'portrait', aspectRatio: Math.max(0.6, Math.min(0.85, aspect)) }
  }
  return { orientation: 'square', aspectRatio: 1 }
}

export function detectCoverPresentationFromImage(img: HTMLImageElement, _url?: string | null): CoverPresentation {
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!nw || !nh) {
    return { orientation: 'square', aspectRatio: 1, zoomScale: 1 }
  }

  const imgAspect = nw / nh
  const fallback = { ...classifyAspect(imgAspect), zoomScale: 1 }

  if (typeof document === 'undefined') return fallback

  const maxDim = 96
  const w = imgAspect >= 1 ? maxDim : Math.max(24, Math.round(maxDim * imgAspect))
  const h = imgAspect >= 1 ? Math.max(24, Math.round(maxDim / imgAspect)) : maxDim

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return fallback

  let data: Uint8ClampedArray
  try {
    ctx.drawImage(img, 0, 0, w, h)
    data = ctx.getImageData(0, 0, w, h).data
  } catch {
    return fallback
  }

  const rowMean = (y: number, x0: number, x1: number): [number, number, number] => {
    let sr = 0
    let sg = 0
    let sb = 0
    const count = Math.max(1, x1 - x0 + 1)
    for (let x = x0; x <= x1; x++) {
      const idx = (y * w + x) * 4
      sr += data[idx]
      sg += data[idx + 1]
      sb += data[idx + 2]
    }
    return [sr / count, sg / count, sb / count]
  }

  const rowMatches = (y: number, ref: [number, number, number]): boolean => {
    let ok = 0
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4
      const diff = Math.max(
        Math.abs(data[idx] - ref[0]),
        Math.abs(data[idx + 1] - ref[1]),
        Math.abs(data[idx + 2] - ref[2])
      )
      if (diff <= 18) ok++
    }
    return ok / w >= 0.94
  }

  const isNeutralBarColor = (c: [number, number, number]): boolean => {
    const maxC = Math.max(c[0], c[1], c[2])
    return maxC <= 45 || colorSaturation(c[0], c[1], c[2]) <= 0.16
  }

  // Pass 1: symmetric top/bottom letterbox bars
  let topRows = 0
  let bottomRows = 0
  const topRef = rowMean(0, 0, w - 1)
  const bottomRef = rowMean(h - 1, 0, w - 1)
  const edgePairDiff = Math.max(
    Math.abs(topRef[0] - bottomRef[0]),
    Math.abs(topRef[1] - bottomRef[1]),
    Math.abs(topRef[2] - bottomRef[2])
  )

  if (edgePairDiff <= 22 && isNeutralBarColor(topRef) && isNeutralBarColor(bottomRef)) {
    const maxY = Math.floor(h * 0.24)
    while (topRows < maxY && rowMatches(topRows, topRef)) topRows++
    while (bottomRows < maxY && rowMatches(h - 1 - bottomRows, bottomRef)) bottomRows++

    const minBars = Math.max(2, Math.round(h * 0.05))
    const symTol = Math.max(2, Math.round(h * 0.04))
    if (topRows < minBars || bottomRows < minBars || Math.abs(topRows - bottomRows) > symTol) {
      topRows = 0
      bottomRows = 0
    }
  }

  // Pass 2: symmetric left/right pillarbox bars within [topRows .. h - 1 - bottomRows]
  const yStart = topRows
  const yEnd = h - 1 - bottomRows
  const activeRows = Math.max(1, yEnd - yStart + 1)

  const colMean = (x: number): [number, number, number] => {
    let sr = 0
    let sg = 0
    let sb = 0
    for (let y = yStart; y <= yEnd; y++) {
      const idx = (y * w + x) * 4
      sr += data[idx]
      sg += data[idx + 1]
      sb += data[idx + 2]
    }
    return [sr / activeRows, sg / activeRows, sb / activeRows]
  }

  const colMatches = (x: number, ref: [number, number, number]): boolean => {
    let ok = 0
    for (let y = yStart; y <= yEnd; y++) {
      const idx = (y * w + x) * 4
      const diff = Math.max(
        Math.abs(data[idx] - ref[0]),
        Math.abs(data[idx + 1] - ref[1]),
        Math.abs(data[idx + 2] - ref[2])
      )
      if (diff <= 18) ok++
    }
    return ok / activeRows >= 0.93
  }

  let leftCols = 0
  let rightCols = 0
  const leftRef = colMean(0)
  const rightRef = colMean(w - 1)
  const sidePairDiff = Math.max(
    Math.abs(leftRef[0] - rightRef[0]),
    Math.abs(leftRef[1] - rightRef[1]),
    Math.abs(leftRef[2] - rightRef[2])
  )

  if (sidePairDiff <= 22 && isNeutralBarColor(leftRef) && isNeutralBarColor(rightRef)) {
    const maxX = Math.floor(w * 0.38)
    while (leftCols < maxX && colMatches(leftCols, leftRef)) leftCols++
    while (rightCols < maxX && colMatches(w - 1 - rightCols, rightRef)) rightCols++

    const minCols = Math.max(3, Math.round(w * 0.08))
    const symTolX = Math.max(3, Math.round(w * 0.05))
    const activeW = w - leftCols - rightCols

    if (
      leftCols >= minCols &&
      rightCols >= minCols &&
      Math.abs(leftCols - rightCols) <= symTolX &&
      activeW / w >= 0.24
    ) {
      // Ensure the inner active region actually differs from the pillarbox bar color
      let innerDiffSum = 0
      let innerSamples = 0
      const sampleEnd = Math.min(w - rightCols - 1, leftCols + 4)
      for (let x = leftCols; x <= sampleEnd; x++) {
        for (let y = yStart; y <= yEnd; y += 2) {
          const idx = (y * w + x) * 4
          innerDiffSum += Math.max(
            Math.abs(data[idx] - leftRef[0]),
            Math.abs(data[idx + 1] - leftRef[1]),
            Math.abs(data[idx + 2] - leftRef[2])
          )
          innerSamples++
        }
      }
      if (innerSamples === 0 || innerDiffSum / innerSamples < 16) {
        leftCols = 0
        rightCols = 0
      }
    } else {
      leftCols = 0
      rightCols = 0
    }
  }

  const contentWidthPct = Math.max(0.24, (w - leftCols - rightCols) / w)
  const contentHeightPct = Math.max(0.4, (h - topRows - bottomRows) / h)
  const contentAspect = (imgAspect * contentWidthPct) / contentHeightPct
  const { orientation, aspectRatio } = classifyAspect(contentAspect)

  const barsDetected = leftCols > 0 || topRows > 0
  let rawZoom = 1
  if (imgAspect >= aspectRatio) {
    rawZoom = Math.max(1 / contentHeightPct, aspectRatio / (imgAspect * contentWidthPct))
  } else {
    rawZoom = Math.max(1 / contentWidthPct, imgAspect / (aspectRatio * contentHeightPct))
  }

  const zoomScale = barsDetected ? Math.min(1.48, Math.max(1, rawZoom + 0.02)) : 1
  return { orientation, aspectRatio, zoomScale }
}

export function analyzeTrackCover(
  trackId: string,
  thumbnailUrl?: string | null,
  uploaderName?: string | null
): Promise<CoverPresentation> {
  const fallback = getInitialCoverPresentation(thumbnailUrl, uploaderName)
  if (typeof window === 'undefined' || !trackId || !thumbnailUrl) {
    return Promise.resolve(fallback)
  }

  const cacheKey = `${trackId}:${thumbnailUrl}`
  const cached = analysisCache.get(cacheKey)
  if (cached) return Promise.resolve(cached)

  const proxiedSrc =
    !thumbnailUrl.startsWith('/api/')
      ? `/api/cover-proxy?cache_id=${encodeURIComponent(trackId)}&url=${encodeURIComponent(thumbnailUrl)}`
      : thumbnailUrl

  return new Promise(resolve => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const result = detectCoverPresentationFromImage(img, thumbnailUrl)
      if (analysisCache.size >= 100) {
        const firstKey = analysisCache.keys().next().value
        if (firstKey) analysisCache.delete(firstKey)
      }
      analysisCache.set(cacheKey, result)
      resolve(result)
    }
    img.onerror = () => {
      resolve(fallback)
    }
    img.src = proxiedSrc
  })
}
