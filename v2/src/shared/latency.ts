/** How many pings the chart and the four figures are worked out from. */
export const pingLimit = 100
/** The same figures as the iPhone app: nearest rank, not interpolated. */
export function latencyStats(samples: number[]) {
  if (!samples.length) return
  const sorted = [...samples].sort((a, b) => a - b)
  const at = (share: number) => sorted[Math.round((sorted.length - 1) * share)]
  return {
    latest: samples.at(-1)!,
    average: samples.reduce((sum, value) => sum + value, 0) / samples.length,
    p50: at(0.5),
    p95: at(0.95),
    p99: at(0.99),
  }
}
