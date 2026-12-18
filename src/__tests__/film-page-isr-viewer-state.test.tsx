/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import UserReviewSection, {
  type UserReviewSectionInitialData,
} from '@/components/UserReviewSection'
import SimilarFilmsWithViewerState from '@/components/SimilarFilmsWithViewerState'

/**
 * The /films/[id] page is ISR cached and shared by every visitor, so it ships
 * no viewer data. These tests pin the client-side fill-in: the viewer's own
 * review and the "Reviewed" badges on similar films load after hydration for
 * signed-in viewers, and signed-out viewers make no extra requests.
 */

let session: { user: { id: string; name: string }; expires: string } | null = null
vi.mock('next-auth/react', () => ({
  useSession: () => ({ data: session, status: session ? 'authenticated' : 'unauthenticated' }),
  signIn: vi.fn(),
}))

const SIGNED_IN = { user: { id: 'me', name: 'Me' }, expires: '2099-01-01T00:00:00.000Z' }

const MY_REVIEW = {
  id: 'review-1',
  overallRating: 7,
  beginning: 'Fine film.',
  middle: null,
  ending: null,
  otherThoughts: null,
  combinedText: 'Fine film.',
  beatRatings: null,
  status: 'approved',
  createdAt: '2026-08-01T00:00:00.000Z',
  user: { id: 'me', name: 'Me', image: null },
}

// What the cached page passes: public reviews, myReview left out.
const cachedPageData: UserReviewSectionInitialData = {
  reviews: [],
  summary: { avgRating: null, totalReviews: 0, distribution: [] },
  totalPages: 1,
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  session = null
  fetchMock = vi.fn(async (url: string) => {
    if (url.startsWith('/api/user/films')) {
      return new Response(JSON.stringify({ films: [{ id: 'f2' }] }), { status: 200 })
    }
    return new Response(
      JSON.stringify({
        reviews: [],
        totalPages: 1,
        myReview: MY_REVIEW,
        summary: { avgRating: null, totalReviews: 0, distribution: [] },
      }),
      { status: 200 },
    )
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderReviews(initialData: UserReviewSectionInitialData) {
  render(
    <UserReviewSection
      filmId="film-1"
      hasGraph={false}
      beats={[]}
      beatSource="none"
      initialData={initialData}
    />,
  )
}

describe('UserReviewSection on the cached film page', () => {
  it('fetches the signed-in viewer\'s own review when the page did not include it', async () => {
    session = SIGNED_IN
    renderReviews(cachedPageData)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /edit your review/i })).toBeInTheDocument(),
    )
    expect(fetchMock).toHaveBeenCalledWith('/api/films/film-1/reviews?page=1')
  })

  it('makes no request for a signed-out viewer', () => {
    renderReviews(cachedPageData)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not refetch when the server already resolved myReview', () => {
    session = SIGNED_IN
    renderReviews({ ...cachedPageData, myReview: null })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('SimilarFilmsWithViewerState', () => {
  const films = [
    { id: 'f1', title: 'One', year: 2001, posterUrl: null, score: 7, userHasReviewed: false },
    { id: 'f2', title: 'Two', year: 2002, posterUrl: null, score: 8, userHasReviewed: false },
  ]

  it('marks the films the signed-in viewer has reviewed', async () => {
    session = SIGNED_IN
    render(<SimilarFilmsWithViewerState films={films} />)
    await waitFor(() => expect(screen.getAllByTestId('reviewed-badge')).toHaveLength(1))
    expect(fetchMock).toHaveBeenCalledWith('/api/user/films?type=reviewed')
  })

  it('shows no badges and makes no request when signed out', () => {
    render(<SimilarFilmsWithViewerState films={films} />)
    expect(screen.queryByTestId('reviewed-badge')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
