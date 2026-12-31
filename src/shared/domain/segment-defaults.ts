import type { SegmentRules } from './segments'

/** What the schema fills in for empty rules. Written out so the browser does not have to download the schema. */
export const noRules = (): SegmentRules => ({
  retention: [],
  tags: [],
  languages: [],
  staffIds: [],
  serviceIds: [],
  minVisits: null,
  maxVisits: null,
  lastVisitBeforeDays: null,
  lastVisitWithinDays: null,
  minPoints: null,
  excludeBooked: true,
})
