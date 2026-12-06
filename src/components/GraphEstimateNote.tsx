// Temporary disclosure shown under the review sentiment line until the
// section-based graph rebuild ships. Most beat scores are not backed by a
// reviewer comment about that specific scene, so they are estimates.
// To remove: delete this file and its single usage in SentimentGraph.tsx.

export const GRAPH_ESTIMATE_NOTE =
  "Scene-by-scene review scores are estimates. Most reviews judge the film as a whole, so many points aren't tied to a comment about that scene."

export default function GraphEstimateNote() {
  return (
    <p
      data-testid="graph-estimate-note"
      className="mt-3 text-xs text-cinema-muted/70 leading-relaxed"
    >
      {GRAPH_ESTIMATE_NOTE}
    </p>
  )
}
