'use client'

import { useRef } from 'react'

// A link that opens its children in a pop-up. Closes with Esc or clicking outside it.
// children can be server-rendered (forms with server actions work inside).
export default function LinkModal({ label, title, children }: { label: string; title: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)

  return (
    <>
      <a
        href="#"
        onClick={(e) => {
          e.preventDefault() // don't jump to the top of the page
          ref.current?.showModal()
        }}
      >
        {label}
      </a>
      <dialog
        ref={ref}
        className="modal"
        aria-label={title}
        onClick={(e) => e.target === e.currentTarget && ref.current?.close()}
      >
        <h3>{title}</h3>
        {children}
      </dialog>
    </>
  )
}
