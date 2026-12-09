'use client'

// Button fixed to the bottom right that switches dark mode on and off.
// It adds the "dark" class to <html> (styled in globals.css) and remembers the choice in this browser.

import { useEffect, useState } from 'react'

export default function DarkModeToggle() {
  const [dark, setDark] = useState(false)

  // Load the saved choice once the page is in the browser
  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage only exists in the browser
      setDark(localStorage.getItem('dark-mode') === 'on')
    } catch {}
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    try {
      localStorage.setItem('dark-mode', dark ? 'on' : 'off')
    } catch {}
  }, [dark])

  return (
    <button type="button" className="dark-toggle" onClick={() => setDark((d) => !d)}>
      {dark ? 'Light mode' : 'Dark mode'}
    </button>
  )
}
