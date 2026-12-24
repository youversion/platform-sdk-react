export function getDayOfYear(date: Date): number {
  // Count local calendar dates on a fixed clock so daylight saving cannot shorten a day.
  const year = date.getFullYear();
  const today = Date.UTC(year, date.getMonth(), date.getDate());
  return (today - Date.UTC(year, 0, 0)) / 86400000;
}
