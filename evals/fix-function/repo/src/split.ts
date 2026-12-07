/** Split a bill in whole cents between people. */
export function splitBill(totalCents: number, people: number): number[] {
  const share = Math.round(totalCents / people);
  return Array.from({ length: people }, () => share);
}
