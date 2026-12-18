'use client'

import { useState, useEffect, useCallback, useMemo } from 'react'
import { useSession, signIn } from 'next-auth/react'
import Image from 'next/image'
import Link from 'next/link'
import { formatReviewProse } from '@/lib/review-prose'
import { userReviewScore } from '@/lib/user-review-score'
import LikeButton from './LikeButton'
import { useReviewLikes, type ReviewLikesMap } from '@/hooks/useReviewLikes'
import { useReplyCounts, type ReplyCountsMap } from '@/hooks/useReplyCounts'

interface BeatInfo {
  label: string
  labelFull?: string
  score: number
}

interface ReviewData {
  id: string
  overallRating: number
  beatRatings?: Record<string, number> | null
  beginning: string | null
  middle: string | null
  ending: string | null
  otherThoughts: string | null
  createdAt: string
  user: { id: string; name: string | null; image: string | null }
}

interface Summary {
  avgRating: number | null
  totalReviews: number
  distribution: { score: number; count: number }[]
}

interface Props {
  filmId: string
  hasGraph: boolean
  beats: BeatInfo[]
  beatSource: 'graph' | 'wiki' | 'none'
  /**
   * Page-1 reviews + community summary + the viewer's own review, fetched
   * during the detail page's server render. When provided, the component
   * seeds its state from it and skips the on-mount GET. "Load more" and
   * post-mutation refetches still hit the route.
   */
  initialData?: UserReviewSectionInitialData
}

/** Select up to 8 beats: peak, lowest, first, last, + 4 evenly distributed.
 *  When `taggingEnabled` is false (wiki source), peak/lowest tags are suppressed. */
function selectBeats(
  beats: BeatInfo[],
  taggingEnabled: boolean
): { beat: BeatInfo; tag: 'peak' | 'lowest' | null }[] {
  if (beats.length <= 8) {
    const peakIdx = beats.reduce((best, b, i) => (b.score > beats[best].score ? i : best), 0)
    const lowIdx = beats.reduce((best, b, i) => (b.score < beats[best].score ? i : best), 0)
    return beats.map((b, i) => ({
      beat: b,
      tag: !taggingEnabled ? null : i === peakIdx ? 'peak' : i === lowIdx ? 'lowest' : null,
    }))
  }

  const peakIdx = beats.reduce((best, b, i) => (b.score > beats[best].score ? i : best), 0)
  const lowIdx = beats.reduce((best, b, i) => (b.score < beats[best].score ? i : best), 0)

  const selectedIndices = new Set<number>()
  selectedIndices.add(0) // first
  selectedIndices.add(beats.length - 1) // last
  if (taggingEnabled) {
    selectedIndices.add(peakIdx)
    selectedIndices.add(lowIdx)
  }

  // Fill remaining slots with evenly distributed points
  const remaining = beats
    .map((_, i) => i)
    .filter((i) => !selectedIndices.has(i))

  const needed = 8 - selectedIndices.size
  if (needed > 0 && remaining.length > 0) {
    const step = remaining.length / needed
    for (let j = 0; j < needed; j++) {
      selectedIndices.add(remaining[Math.round(j * step)])
    }
  }

  const sorted = Array.from(selectedIndices).sort((a, b) => a - b)
  return sorted.map((i) => ({
    beat: beats[i],
    tag: !taggingEnabled ? null : i === peakIdx ? 'peak' : i === lowIdx ? 'lowest' : null,
  }))
}

/**
 * Chrome for a beat slider the viewer has not rated: no gold track fill and a
 * hollow ivory ring for the thumb. Tailwind's `accent-*` utility only recolors
 * a *solid* native thumb, so the ring needs real rules against the vendor
 * pseudo-elements, and those only apply once the input itself opts out of the
 * native appearance. Scoped to this class so the rated sliders and the
 * overall-rating slider keep their default accent styling.
 */
const UNRATED_SLIDER_CSS = `
.beat-slider-unrated {
  -webkit-appearance: none;
  appearance: none;
  background: transparent;
}
.beat-slider-unrated::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 9999px;
  background: rgba(240, 230, 211, 0.15);
}
.beat-slider-unrated::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  margin-top: -6px;
  border-radius: 9999px;
  background: transparent;
  border: 2px solid rgba(240, 230, 211, 0.45);
}
.beat-slider-unrated::-moz-range-track {
  height: 4px;
  border-radius: 9999px;
  background: rgba(240, 230, 211, 0.15);
}
.beat-slider-unrated::-moz-range-progress {
  background: transparent;
}
.beat-slider-unrated::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border-radius: 9999px;
  background: transparent;
  border: 2px solid rgba(240, 230, 211, 0.45);
}
`

interface ExistingReview {
  id: string
  overallRating: number
  beginning: string | null
  middle: string | null
  ending: string | null
  otherThoughts: string | null
  combinedText: string | null
  beatRatings: Record<string, number> | null
  status: string
  createdAt: string
  user: { id: string; name: string | null; image: string | null }
}

/**
 * Page-1 reviews, community summary and the viewer's own review, produced
 * by the detail page's server render and passed down so the component can
 * skip its on-mount fetch.
 */
export interface UserReviewSectionInitialData {
  reviews: ReviewData[]
  summary: Summary
  totalPages: number
  // undefined = the server did not resolve the viewer (the film page is ISR
  // cached and viewer-agnostic), so the viewer's own review is fetched on the
  // client after hydration. null = resolved, and the viewer has no review.
  myReview?: ExistingReview | null
}

export default function UserReviewSection({
  filmId,
  hasGraph,
  beats,
  beatSource,
  initialData,
}: Props) {
  const { data: session } = useSession()
  const [overallRating, setOverallRating] = useState(5.5)
  const [beatRatings, setBeatRatings] = useState<Record<string, number>>({})
  const [thoughts, setThoughts] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Existing review state, seeded from initialData (server render) when present
  const [myReview, setMyReview] = useState<ExistingReview | null>(initialData?.myReview ?? null)
  const [editing, setEditing] = useState(false)

  // Community data, seeded from initialData (server render) when present
  const [reviews, setReviews] = useState<ReviewData[]>(initialData?.reviews ?? [])
  const [summary, setSummary] = useState<Summary | null>(initialData?.summary ?? null)
  const [page, setPage] = useState(1)
  const [totalPages, setTotalPages] = useState(initialData?.totalPages ?? 1)
  const [showAll, setShowAll] = useState(false)
  const [loading, setLoading] = useState(!initialData)

  // Like counts + the viewer's liked state for the currently visible cards.
  // Reviews are collapsed behind "Show all", so only fetch once expanded. The
  // hook re-runs whenever the id set changes (Load more, post/delete refetch).
  const visibleReviewIds = useMemo(
    () => (showAll ? reviews.map((r) => r.id) : []),
    [showAll, reviews],
  )
  const likesMap = useReviewLikes(visibleReviewIds)
  const replyCounts = useReplyCounts(visibleReviewIds)

  // Peak/lowest tagging only makes sense when beats have real NLP scores
  const taggingEnabled = beatSource === 'graph'
  const hasBeats = beats.length > 0
  const selectedBeats = useMemo(() => selectBeats(beats, taggingEnabled), [beats, taggingEnabled])

  // beatRatings holds ONLY the beats the viewer deliberately rated. There is
  // no seeding pass: an untouched beat has no key, renders as unrated, and is
  // never sent. A slider's onChange is what promotes a beat to rated.
  const ratedCount = Object.keys(beatRatings).length

  const fetchReviews = useCallback(async (p: number) => {
    try {
      const res = await fetch(`/api/films/${filmId}/reviews?page=${p}`)
      if (res.ok) {
        const data = await res.json()
        if (p === 1) {
          setReviews(data.reviews)
        } else {
          setReviews((prev) => [...prev, ...data.reviews])
        }
        setSummary(data.summary)
        setTotalPages(data.totalPages)
        // Set existing review if present
        if (data.myReview && p === 1) {
          setMyReview(data.myReview)
        }
      }
    } catch {
      // silently fail
    } finally {
      setLoading(false)
    }
  }, [filmId])

  useEffect(() => {
    // Page-1 reviews are server-rendered via initialData; skip the on-mount
    // fetch. "Load more" (page 2+) and post-mutation refetches still call the route.
    if (initialData) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- TODO(lint): fetch-on-mount pattern; revisit when migrating to Suspense or React Query
    fetchReviews(1)
  }, [fetchReviews, initialData])

  // The cached film page ships public reviews only. For a signed-in viewer,
  // look up their own review (the reviews route returns it as myReview).
  const viewerId = session?.user?.id ?? null
  const myReviewResolved = initialData?.myReview !== undefined
  useEffect(() => {
    if (!initialData || myReviewResolved || !viewerId) return
    let cancelled = false
    fetch(`/api/films/${filmId}/reviews?page=1`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && data?.myReview) setMyReview(data.myReview)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [filmId, initialData, myReviewResolved, viewerId])

  function startEditing() {
    if (!myReview) return
    setOverallRating(myReview.overallRating)
    setThoughts(formatReviewProse(myReview))
    // Seed only the beats this review actually rated: a stored value, and a
    // beat still in the current selection. No default fill. A review that
    // rated 2 of 8 beats reopens with those 2 rated and the other 6 unrated,
    // so resubmitting unchanged rewrites exactly what was there. Stored
    // labels the film no longer shows are dropped, since the viewer has no
    // slider to keep or clear them with.
    const stored = myReview.beatRatings ?? {}
    const seeded: Record<string, number> = {}
    for (const { beat } of selectedBeats) {
      const value = stored[beat.label]
      if (typeof value === 'number') seeded[beat.label] = value
    }
    setBeatRatings(seeded)
    setEditing(true)
    setSubmitted(false)
  }

  async function handleSubmit() {
    if (!session) {
      signIn()
      return
    }

    setSubmitting(true)
    setError(null)

    try {
      const res = await fetch(`/api/films/${filmId}/reviews`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Send beatRatings only when the viewer rated at least one beat.
          // undefined is dropped by JSON.stringify, and the route stores an
          // absent key as SQL NULL rather than an empty map.
          overallRating,
          beginning: thoughts.trim() || undefined,
          beatRatings: hasBeats && ratedCount > 0 ? beatRatings : undefined,
        }),
      })

      if (!res.ok) {
        const data = await res.json()
        setError(data.error || 'Failed to submit review')
        return
      }

      setSubmitted(true)
      setEditing(false)
      fetchReviews(1)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  const maxCount = summary?.distribution
    ? Math.max(...summary.distribution.map((d) => d.count), 1)
    : 1

  return (
    <div className="space-y-6">
      {/* Review Form */}
      <div className="bg-cinema-darker rounded-lg border border-cinema-border p-6">
        {!session && (
          <div className="bg-cinema-gold/10 border border-cinema-gold/20 rounded-lg p-3 mb-4 text-center">
            <span className="text-sm text-cinema-gold">
              Sign in or create a free account to contribute your review
            </span>
          </div>
        )}

        {/* Show existing review if user already reviewed and not editing */}
        {myReview && !editing && !submitted ? (
          <div className="space-y-4">
            <h3 className="font-[family-name:var(--font-playfair)] text-lg text-cinema-cream">
              Your Review
            </h3>
            <div className="bg-cinema-card border border-cinema-border rounded-lg p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-sm text-cinema-muted">
                  Submitted {new Date(myReview.createdAt).toLocaleDateString()}
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className="text-xs px-2 py-0.5 rounded"
                    style={{
                      backgroundColor:
                        myReview.status === 'approved'
                          ? 'rgba(45,212,168,0.15)'
                          : myReview.status === 'flagged'
                            ? 'rgba(200,169,81,0.15)'
                            : 'rgba(239,68,68,0.15)',
                      color:
                        myReview.status === 'approved'
                          ? 'var(--cinema-teal)'
                          : myReview.status === 'flagged'
                            ? 'var(--cinema-gold)'
                            : '#ef4444',
                    }}
                  >
                    {myReview.status === 'approved' ? 'Live' : myReview.status === 'flagged' ? 'Under review' : 'Rejected'}
                  </span>
                  {(() => {
                    const score = userReviewScore(myReview.overallRating, myReview.beatRatings)
                    return (
                      <span
                        className="text-sm font-bold px-2 py-0.5 rounded"
                        title="Half your beat ratings, half your overall rating"
                        style={{
                          backgroundColor:
                            score >= 8 ? 'var(--cinema-teal)' : score >= 6 ? 'var(--cinema-gold)' : '#ef4444',
                          color: 'var(--cinema-card)',
                        }}
                      >
                        {score.toFixed(1)}
                      </span>
                    )
                  })()}
                </div>
              </div>
              {(() => {
                const prose = formatReviewProse(myReview)
                return prose ? (
                  <p className="text-sm text-cinema-cream/80 leading-relaxed whitespace-pre-line">{prose}</p>
                ) : null
              })()}
              {myReview.beatRatings && Object.keys(myReview.beatRatings).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {Object.entries(myReview.beatRatings).map(([label, score]) => (
                    <span
                      key={label}
                      className="text-[10px] px-2 py-0.5 rounded-full border"
                      style={{
                        borderColor: score >= 8 ? '#2DD4A840' : score >= 6 ? '#C8A95140' : '#ef444440',
                        color: score >= 8 ? 'var(--cinema-teal)' : score >= 6 ? 'var(--cinema-gold)' : '#ef4444',
                      }}
                    >
                      {label}: {score.toFixed(1)}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={startEditing}
              className="text-sm text-cinema-gold hover:text-cinema-gold/80 transition-colors border border-cinema-gold/30 px-4 py-2 rounded-lg hover:bg-cinema-gold/10"
            >
              Edit your review
            </button>
          </div>
        ) : submitted && !editing ? (
          <div className="text-center py-8">
            <div className="text-3xl mb-2">✓</div>
            <p className="text-cinema-cream text-lg font-medium">Review submitted!</p>
            <p className="text-cinema-muted text-sm mt-1">
              Your review is now live. It may be flagged for review if our system detects anything unusual.
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            <h3 className="font-[family-name:var(--font-playfair)] text-lg text-cinema-cream">
              {editing ? 'Edit your Review' : 'Write a Review'}
            </h3>

            {!hasGraph && (
              <div className="bg-cinema-teal/10 border border-cinema-teal/20 rounded-lg p-3">
                <span className="text-sm text-cinema-teal">
                  Help build this film&apos;s graph — your review helps create one
                </span>
              </div>
            )}

            {/* Beat Sliders first: shown for any film with beats (NLP graph or Wikipedia source) */}
            {hasBeats && selectedBeats.length > 0 && (
              <div>
                <style>{UNRATED_SLIDER_CSS}</style>
                <div className="flex items-baseline justify-between gap-3 mb-4">
                  <p className="text-sm text-cinema-muted">Rate each story beat:</p>
                  <p className="text-xs text-cinema-muted shrink-0" aria-live="polite">
                    {ratedCount} of {selectedBeats.length} rated
                  </p>
                </div>
                <div className="space-y-3">
                  {selectedBeats.map(({ beat, tag }) => {
                    const borderColor =
                      tag === 'peak'
                        ? 'rgba(45,212,168,0.3)'
                        : tag === 'lowest'
                          ? 'rgba(239,68,68,0.3)'
                          : 'rgba(255,255,255,0.06)'
                    // A beat is rated iff it has a key. The slider still needs
                    // a numeric position when unrated, so it falls back to the
                    // midpoint for display only; that 5.5 never enters state
                    // and never reaches the request body.
                    const rating = beatRatings[beat.label]
                    const isRated = rating !== undefined
                    const beatName = beat.labelFull ?? beat.label
                    return (
                      <div
                        key={beat.label}
                        className="rounded-lg"
                        style={{
                          padding: '16px 18px',
                          border: `1px solid ${borderColor}`,
                          backgroundColor: 'rgba(255,255,255,0.02)',
                        }}
                      >
                        <div className="flex justify-between items-start mb-2">
                          <div className="flex-1 mr-3">
                            <span
                              className={`text-sm leading-snug block ${
                                isRated ? 'text-cinema-cream' : 'text-cinema-cream/45'
                              }`}
                              title={beatName}
                            >
                              {beatName}
                            </span>
                            {tag === 'peak' && (
                              <span className="text-[10px] text-cinema-teal mt-0.5 inline-block">
                                ⬆ Peak moment
                              </span>
                            )}
                            {tag === 'lowest' && (
                              <span className="text-[10px] text-red-400 mt-0.5 inline-block">
                                ⬇ Lowest moment
                              </span>
                            )}
                          </div>
                          {isRated ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <span className="text-cinema-gold font-bold text-lg">
                                {rating.toFixed(1)}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setBeatRatings((prev) => {
                                    const next = { ...prev }
                                    delete next[beat.label]
                                    return next
                                  })
                                }
                                aria-label={`Clear your rating for ${beatName}`}
                                className="flex items-center justify-center rounded text-cinema-muted hover:text-cinema-cream focus-visible:text-cinema-cream transition-colors"
                                style={{ minWidth: 44, minHeight: 44 }}
                              >
                                <span aria-hidden="true" className="text-base leading-none">
                                  ✕
                                </span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-cinema-cream/40 text-sm shrink-0">
                              Not rated
                            </span>
                          )}
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={10}
                          step={0.5}
                          value={beatRatings[beat.label] ?? 5.5}
                          aria-valuetext={isRated ? undefined : 'Not rated'}
                          onChange={(e) =>
                            setBeatRatings((prev) => ({
                              ...prev,
                              [beat.label]: parseFloat(e.target.value),
                            }))
                          }
                          className={
                            isRated ? 'w-full accent-cinema-gold' : 'w-full beat-slider-unrated'
                          }
                        />
                        <div className="flex justify-between text-[10px] text-cinema-muted/50 mt-1">
                          <span>Hated it</span>
                          <span>Neutral</span>
                          <span>Loved it</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
                <p className="text-xs text-cinema-muted/70 mt-3">
                  Beats you skip are left out of your arc.
                </p>
              </div>
            )}

            {/* Overall Rating, after the beats. Your review score is half the
                average of your beat ratings and half this slider; the film's
                audience graph uses beat ratings only. */}
            <div>
              <label className="block text-sm text-cinema-muted mb-2">
                Overall Rating: <span className="text-cinema-gold font-bold text-lg">{overallRating}</span>
              </label>
              <input
                type="range"
                min={1}
                max={10}
                step={0.5}
                value={overallRating}
                onChange={(e) => setOverallRating(parseFloat(e.target.value))}
                className="w-full accent-cinema-gold"
              />
              <div className="flex justify-between text-xs text-cinema-muted/60 mt-1">
                <span>1</span>
                <span>5.5</span>
                <span>10</span>
              </div>
              {hasBeats && selectedBeats.length > 0 && (
                <p className="text-xs text-cinema-muted/70 mt-2">
                  Your review score is half your beat ratings, half this rating.
                </p>
              )}
            </div>

            {/* Prose */}
            <div>
              <TextArea
                label="Your thoughts"
                placeholder="What stood out to you?"
                value={thoughts}
                onChange={setThoughts}
              />
            </div>

            {error && (
              <p className="text-red-400 text-sm">{error}</p>
            )}

            <button
              onClick={handleSubmit}
              disabled={submitting}
              className="w-full py-3 rounded-lg font-medium transition-all duration-200 disabled:opacity-50"
              style={{
                backgroundColor: session ? 'var(--cinema-gold)' : 'transparent',
                color: session ? 'var(--cinema-card)' : 'var(--cinema-gold)',
                border: session ? 'none' : '1px solid var(--cinema-gold)',
              }}
            >
              {submitting
                ? 'Submitting...'
                : session
                  ? editing
                    ? 'Update Review'
                    : 'Submit Review'
                  : 'Sign in to Review'}
            </button>
          </div>
        )}
      </div>

      {/* Community Summary */}
      {summary && summary.totalReviews > 0 && (
        <div className="bg-cinema-darker rounded-lg border border-cinema-border p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-[family-name:var(--font-playfair)] text-lg text-cinema-cream">
              Community Reviews
            </h3>
            <div className="flex items-baseline gap-2">
              <span className="font-[family-name:var(--font-bebas)] text-3xl text-cinema-gold">
                {summary.avgRating?.toFixed(1)}
              </span>
              <span className="text-xs text-cinema-muted">
                from {summary.totalReviews} review{summary.totalReviews !== 1 ? 's' : ''}
              </span>
            </div>
          </div>

          {/* Score Distribution */}
          <div className="space-y-1">
            {summary.distribution.map((d) => (
              <div key={d.score} className="flex items-center gap-2 text-xs">
                <span className="w-4 text-cinema-muted text-right">{d.score}</span>
                <div className="flex-1 h-3 bg-cinema-card rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${(d.count / maxCount) * 100}%`,
                      backgroundColor: d.score >= 8 ? 'var(--cinema-teal)' : d.score >= 6 ? 'var(--cinema-gold)' : '#ef4444',
                    }}
                  />
                </div>
                <span className="w-4 text-cinema-muted">{d.count}</span>
              </div>
            ))}
          </div>

          {/* Reviews List */}
          {!showAll && summary.totalReviews > 0 && (
            <button
              onClick={() => setShowAll(true)}
              className="text-sm text-cinema-gold hover:text-cinema-gold/80 transition-colors"
            >
              Show all {summary.totalReviews} reviews ↓
            </button>
          )}

          {showAll && (
            <div className="space-y-3">
              {reviews.map((review) => (
                <ReviewCard key={review.id} review={review} currentUserId={session?.user?.id} likesMap={likesMap} replyCounts={replyCounts} onDelete={async (id) => {
                  const res = await fetch(`/api/reviews/${id}`, { method: 'DELETE' })
                  if (res.ok) {
                    setReviews((prev) => prev.filter((r) => r.id !== id))
                    fetchReviews(1)
                  }
                }} />
              ))}
              {page < totalPages && (
                <button
                  onClick={() => {
                    const next = page + 1
                    setPage(next)
                    fetchReviews(next)
                  }}
                  className="text-sm text-cinema-gold hover:text-cinema-gold/80 transition-colors"
                >
                  Load more
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {loading && (
        <div className="text-center py-4 text-cinema-muted text-sm">Loading reviews...</div>
      )}
    </div>
  )
}

function TextArea({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string
  placeholder: string
  value: string
  onChange: (v: string) => void
}) {
  return (
    <div>
      <label className="block text-sm text-cinema-muted mb-1">{label}</label>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={3}
        className="w-full bg-cinema-card border border-cinema-border rounded-lg px-3 py-2 text-sm text-cinema-cream placeholder:text-cinema-muted/40 focus:outline-none focus:border-cinema-gold/40 resize-none"
      />
    </div>
  )
}

function ReviewCard({
  review,
  currentUserId,
  likesMap,
  replyCounts,
  onDelete,
}: {
  review: ReviewData
  currentUserId?: string
  likesMap: ReviewLikesMap
  replyCounts: ReplyCountsMap
  onDelete: (id: string) => void
}) {
  return (
    <div className="bg-cinema-card border border-cinema-border rounded-lg p-4">
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-2">
          {review.user.name ? (
            <Link href={`/profile/${review.user.id}`} className="flex items-center gap-2 group cursor-pointer">
              {review.user.image ? (
                <Image
                  src={review.user.image}
                  alt={review.user.name}
                  width={28}
                  height={28}
                  className="rounded-full object-cover"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-cinema-gold/20 flex items-center justify-center text-cinema-gold text-xs">
                  {review.user.name[0]}
                </div>
              )}
              <span className="text-sm text-cinema-cream group-hover:underline group-hover:decoration-cinema-gold/50 group-hover:underline-offset-2">
                {review.user.name}
              </span>
            </Link>
          ) : (
            <>
              <div className="w-7 h-7 rounded-full bg-cinema-gold/20 flex items-center justify-center text-cinema-gold text-xs">
                ?
              </div>
              <span className="text-sm text-cinema-cream">Anonymous</span>
            </>
          )}
          <span className="text-xs text-cinema-muted">
            {new Date(review.createdAt).toLocaleDateString()}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {(() => {
            const score = userReviewScore(review.overallRating, review.beatRatings)
            return (
              <span
                className="text-sm font-bold px-2 py-0.5 rounded"
                style={{
                  backgroundColor:
                    score >= 8 ? 'var(--cinema-teal)' : score >= 6 ? 'var(--cinema-gold)' : '#ef4444',
                  color: 'var(--cinema-card)',
                }}
              >
                {score.toFixed(1)}
              </span>
            )
          })()}
          {currentUserId === review.user.id && (
            <button
              onClick={() => onDelete(review.id)}
              className="text-xs text-red-400 hover:text-red-300"
            >
              Delete
            </button>
          )}
        </div>
      </div>
      {(() => {
        const prose = formatReviewProse(review)
        return prose ? (
          <p className="text-sm text-cinema-cream/80 leading-relaxed whitespace-pre-line">{prose}</p>
        ) : null
      })()}
      {(() => {
        const like = likesMap[review.id] ?? { count: 0, liked: false }
        // Logged-out viewers get a sign-in prompt on tap; a review's author
        // gets a read-only count (server enforces the no-self-like rule too).
        const isOwner = currentUserId === review.user.id
        const mode = !currentUserId ? 'signin' : isOwner ? 'readonly' : 'interactive'
        // The bordered row always renders now that it carries the discuss
        // link. The like control keeps its old visibility rule: hidden only
        // on a read-only card with zero likes; interactive and signin cards
        // show it so a viewer can like from zero or be prompted to sign in.
        const showLikeButton = mode !== 'readonly' || like.count > 0
        const replyCount = replyCounts[review.id] ?? 0
        return (
          <div className="flex items-center mt-3 pt-3 border-t border-cinema-border">
            {showLikeButton && (
              <LikeButton
                reviewId={review.id}
                initialCount={like.count}
                initialLiked={like.liked}
                mode={mode}
              />
            )}
            <Link
              href={`/reviews/${review.id}`}
              className="ml-auto text-xs text-cinema-muted hover:text-cinema-gold transition-colors"
            >
              {replyCount > 0
                ? `${replyCount} ${replyCount === 1 ? 'reply' : 'replies'}`
                : 'Reply'}
            </Link>
          </div>
        )
      })()}
    </div>
  )
}
