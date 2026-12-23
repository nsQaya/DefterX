import { describe, expect, it } from "vitest";
import { computeInstallmentDueDates, computeInstallmentPostingDates } from "../../src/modules/scheduled-transactions/installment-schedule";

function isoDays(dates: Date[]): string[] {
  return dates.map((date) => date.toISOString().slice(0, 10));
}

describe("computeInstallmentDueDates", () => {
  it("closes in the same month when the purchase is on or before the statement day", () => {
    const dates = computeInstallmentDueDates(new Date("2026-03-05T12:00:00.000Z"), 10, 10, 3);
    expect(isoDays(dates)).toEqual(["2026-03-20", "2026-04-20", "2026-05-20"]);
  });

  it("rolls to next month's statement when the purchase is after the statement day", () => {
    const dates = computeInstallmentDueDates(new Date("2026-03-15T12:00:00.000Z"), 10, 10, 1);
    expect(isoDays(dates)).toEqual(["2026-04-20"]);
  });

  it("rolls the closing day over into the next month when the due offset crosses a month boundary", () => {
    const dates = computeInstallmentDueDates(new Date("2026-01-05T12:00:00.000Z"), 28, 10, 1);
    expect(isoDays(dates)).toEqual(["2026-02-07"]);
  });

  it("carries a December purchase into the next calendar year", () => {
    const dates = computeInstallmentDueDates(new Date("2026-12-15T12:00:00.000Z"), 10, 5, 2);
    expect(isoDays(dates)).toEqual(["2027-01-15", "2027-02-15"]);
  });

  it("falls exactly on the statement day when the due offset is zero", () => {
    const dates = computeInstallmentDueDates(new Date("2026-06-01T12:00:00.000Z"), 15, 0, 1);
    expect(isoDays(dates)).toEqual(["2026-06-15"]);
  });
});

describe("computeInstallmentPostingDates", () => {
  it("keeps the purchase date and repeats its day-of-month for every following installment", () => {
    const dates = computeInstallmentPostingDates(new Date("2026-12-04T09:00:00.000Z"), 10, 4);
    expect(dates.map((date) => date.toISOString())).toEqual([
      "2026-12-04T09:00:00.000Z",
      "2027-01-04T09:00:00.000Z",
      "2027-02-04T09:00:00.000Z",
      "2027-03-04T09:00:00.000Z",
    ]);
  });

  it("keeps a purchase made after the statement day on the following statements", () => {
    // Statement day 10; bought on the 15th, so installment 1 is on next month's
    // statement and each later one stays one statement further out.
    const dates = computeInstallmentPostingDates(new Date("2026-03-15T09:00:00.000Z"), 10, 3);
    expect(isoDays(dates)).toEqual(["2026-03-15", "2026-04-15", "2026-05-15"]);
  });

  it("clamps a 31st into a shorter month without leaving its statement window", () => {
    const dates = computeInstallmentPostingDates(new Date("2026-01-31T09:00:00.000Z"), 10, 3);
    expect(isoDays(dates)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
  });

  it("pushes a clamped date forward when a statement day of 28 would pull it into the previous statement", () => {
    // Bought Jan 30 with statement day 28: installment 1 closes Feb 28, installment 2
    // must close Mar 28. Feb 28 is Feb's closing day itself, so it moves to Mar 1.
    const dates = computeInstallmentPostingDates(new Date("2026-01-30T09:00:00.000Z"), 28, 3);
    expect(isoDays(dates)).toEqual(["2026-01-30", "2026-03-01", "2026-03-30"]);
  });

  it("treats a purchase on the statement day as part of that statement", () => {
    const dates = computeInstallmentPostingDates(new Date("2026-06-10T09:00:00.000Z"), 10, 2);
    expect(isoDays(dates)).toEqual(["2026-06-10", "2026-07-10"]);
  });

  it("carries a December purchase into the next calendar year", () => {
    const dates = computeInstallmentPostingDates(new Date("2026-12-23T09:00:00.000Z"), 10, 3);
    expect(isoDays(dates)).toEqual(["2026-12-23", "2027-01-23", "2027-02-23"]);
  });
});
