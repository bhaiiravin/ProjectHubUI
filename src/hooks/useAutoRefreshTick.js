import { useEffect, useState } from 'react'

export const DEFAULT_AUTO_REFRESH_INTERVAL_MS = 30_000

/**
 * Advances on a predictable cadence so data screens can re-request their
 * existing API data without navigation or a browser reload.
 */
export default function useAutoRefreshTick(intervalMs = DEFAULT_AUTO_REFRESH_INTERVAL_MS) {
  const [tick, setTick] = useState(0)

  useEffect(() => {
    const interval = window.setInterval(() => {
      setTick((current) => current + 1)
    }, intervalMs)

    return () => window.clearInterval(interval)
  }, [intervalMs])

  return tick
}
