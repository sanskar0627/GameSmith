import * as React from "react"

const MOBILE_BREAKPOINT = 768
/** Phones: narrow, or a phone held sideways (short and not desktop-wide). */
const QUERY = `(max-width: ${MOBILE_BREAKPOINT - 1}px), (max-height: 500px) and (max-width: 1023px)`
/** A dual-screen device spanned across a vertical hinge (Surface Duo, Galaxy Fold). */
const SPANNED_QUERY = "(horizontal-viewport-segments: 2)"

/** Subscribes to a media query; no effect, no extra render. False on the server. */
export function useMediaQuery(query: string) {
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      const mql = window.matchMedia(query)
      mql.addEventListener("change", onChange)
      return () => mql.removeEventListener("change", onChange)
    },
    [query]
  )
  return React.useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false
  )
}

/** True below 768px, and on phones in landscape. */
export function useIsMobile() {
  return useMediaQuery(QUERY)
}

/** True when the window spans both screens of a dual-screen device. */
export function useIsSpanned() {
  return useMediaQuery(SPANNED_QUERY)
}
