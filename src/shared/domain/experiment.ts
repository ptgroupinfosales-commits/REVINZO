/** Smaller groups than this say nothing, whatever the numbers look like. */
export const MIN_GROUP = 30

export interface Group {
  customers: number
  visited: number
}
export type Verdict = 'too_few' | 'unclear' | 'more' | 'fewer'

/** Compares two random groups with a two-proportion z-test at 95 %. A statement about chance, not a prediction. */
export function compareGroups(messaged: Group, control: Group): { verdict: Verdict; differencePoints: number } {
  const share = (g: Group) => (g.customers ? g.visited / g.customers : 0)
  const difference = share(messaged) - share(control)
  const differencePoints = Math.round(difference * 1000) / 10
  if (messaged.customers < MIN_GROUP || control.customers < MIN_GROUP) return { verdict: 'too_few', differencePoints }
  const pooled = (messaged.visited + control.visited) / (messaged.customers + control.customers)
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / messaged.customers + 1 / control.customers))
  if (error === 0 || Math.abs(difference / error) < 1.96) return { verdict: 'unclear', differencePoints }
  return { verdict: difference > 0 ? 'more' : 'fewer', differencePoints }
}
