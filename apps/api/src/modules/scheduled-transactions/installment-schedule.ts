const dayMs = 86_400_000;

/**
 * Due dates for each installment of a card purchase, anchored to the card's
 * real statement cycle rather than "purchase date + N months": a purchase on
 * or before the statement day closes on that same month's statement, a later
 * purchase rolls to next month's, and every following installment is one
 * calendar month after that.
 */
export function computeInstallmentDueDates(
  purchaseDate: Date,
  statementDay: number,
  paymentDueOffsetDays: number,
  installmentCount: number,
): Date[] {
  const firstMonthOffset = purchaseDate.getUTCDate() <= statementDay ? 0 : 1;
  return Array.from({ length: installmentCount }, (_, index) => {
    const closingDate = new Date(Date.UTC(
      purchaseDate.getUTCFullYear(),
      purchaseDate.getUTCMonth() + firstMonthOffset + index,
      statementDay,
    ));
    return new Date(closingDate.getTime() + paymentDueOffsetDays * dayMs);
  });
}

/**
 * Statement a purchase made on `purchaseDate` lands on: its closing date is the
 * statement day of the purchase's own month when the purchase is on or before
 * that day, otherwise of the next month. Compared by calendar (UTC) day, so a
 * purchase made on the statement day itself belongs to that statement.
 */
function firstStatementMonthOffset(purchaseDate: Date, statementDay: number): 0 | 1 {
  return purchaseDate.getUTCDate() <= statementDay ? 0 : 1;
}

/**
 * Transaction dates for the N expense records an installment purchase is split
 * into. Installment 1 is the purchase date itself. Every following installment
 * is the same day-of-month (and time) one more month on, nudged - only when a
 * short month or a statement day of 28 would otherwise push it across a statement
 * boundary - back inside the statement window it belongs to, so it always lands
 * on the k-th statement (see `getAccountStatement`, which windows by UTC day).
 */
export function computeInstallmentPostingDates(
  purchaseDate: Date,
  statementDay: number,
  installmentCount: number,
): Date[] {
  const offset = firstStatementMonthOffset(purchaseDate, statementDay);
  const year = purchaseDate.getUTCFullYear();
  const month = purchaseDate.getUTCMonth();
  const day = purchaseDate.getUTCDate();
  const timeOfDay = purchaseDate.getTime() - Date.UTC(year, month, day);
  return Array.from({ length: installmentCount }, (_, index) => {
    if (index === 0) return new Date(purchaseDate);
    const lastDayOfMonth = new Date(Date.UTC(year, month + index + 1, 0)).getUTCDate();
    const candidate = Date.UTC(year, month + index, Math.min(day, lastDayOfMonth)) + timeOfDay;
    const windowStart = Date.UTC(year, month + offset + index - 1, statementDay) + dayMs;
    const windowEnd = Date.UTC(year, month + offset + index, statementDay) + dayMs - 1;
    return new Date(Math.min(Math.max(candidate, windowStart), windowEnd));
  });
}
