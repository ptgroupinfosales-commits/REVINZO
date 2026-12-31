/** Value for <input type="datetime-local"> in the business's timezone. `parseDateTime` is the way back. */
export const toLocalInput = (iso: string, timeZone: string): string =>
  new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)).replace(' ', 'T')
