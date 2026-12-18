'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import SimilarFilmsSection from './SimilarFilmsSection'
import type { SimilarFilmCardProps } from './SimilarFilmCard'

type Props = {
  // Public card data from the ISR-cached film page. userHasReviewed is
  // ignored here and resolved per viewer after hydration.
  films: SimilarFilmCardProps[]
}

/**
 * The film page is cached (ISR) and shared by every visitor, so it cannot
 * know who is looking. This wrapper fills in the per-viewer "Reviewed" badge
 * on the client: signed-out visitors never fetch, signed-in ones make one
 * request to the list of films they have reviewed.
 */
export default function SimilarFilmsWithViewerState({ films }: Props) {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? null
  const [reviewed, setReviewed] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (!userId || films.length === 0) return
    let cancelled = false
    fetch('/api/user/films?type=reviewed')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { films?: { id: string }[] } | null) => {
        if (cancelled || !data?.films) return
        setReviewed(new Set(data.films.map((f) => f.id)))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [userId, films.length])

  return (
    <SimilarFilmsSection
      films={films.map((f) => ({ ...f, userHasReviewed: userId ? reviewed.has(f.id) : false }))}
    />
  )
}
