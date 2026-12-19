import { useEffect, useState } from 'react'
import { taskDates } from '../shared/taskViews'

// Today in the chosen timezone. A check every few seconds survives sleep,
// unlike one timer for midnight, and only a new day renders again.
export function useToday(timezone: string) {
  const [, changed] = useState('')
  const today = taskDates('', timezone).today
  useEffect(() => {
    const check = () => changed(taskDates('', timezone).today)
    check()
    const timer = window.setInterval(check, 5000)
    return () => window.clearInterval(timer)
  }, [timezone])
  return today
}
