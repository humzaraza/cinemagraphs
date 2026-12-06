/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import SentimentGraph from '@/components/SentimentGraph'
import { GRAPH_ESTIMATE_NOTE } from '@/components/GraphEstimateNote'
import type { SentimentDataPoint } from '@/lib/types'

const audienceData = {
  userReviewCount: 0,
  beatAverages: {},
  liveSessionCount: 0,
  reactionScores: [],
}

const dataPoints: SentimentDataPoint[] = [
  { timeStart: 0, timeEnd: 30, timeMidpoint: 15, score: 7, label: 'Opening', confidence: 'medium', reviewEvidence: '' },
  { timeStart: 30, timeEnd: 60, timeMidpoint: 45, score: 8, label: 'Middle', confidence: 'low', reviewEvidence: '' },
  { timeStart: 60, timeEnd: 90, timeMidpoint: 75, score: 6.5, label: 'Ending', confidence: 'high', reviewEvidence: '' },
]

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(audienceData))))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SentimentGraph: estimate note', () => {
  it('shows the estimate note under the review line', () => {
    render(
      <SentimentGraph
        dataPoints={dataPoints}
        overallScore={7.2}
        runtime={90}
        filmId="film-1"
        initialAudienceData={audienceData}
      />,
    )
    expect(screen.getByTestId('graph-estimate-note').textContent).toBe(GRAPH_ESTIMATE_NOTE)
  })

  it('does not show the note in the empty state', () => {
    render(
      <SentimentGraph dataPoints={[]} overallScore={7} filmId="film-1" initialAudienceData={audienceData} />,
    )
    expect(screen.queryByTestId('graph-estimate-note')).toBeNull()
  })
})
