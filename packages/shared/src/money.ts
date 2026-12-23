const MONEY_PATTERN = /^(0|[1-9]\d{0,13})(\.\d{1,6})?$/;

/** Fixed scale money for validation/comparison only. Persisted arithmetic remains PostgreSQL NUMERIC. */
export class Money {
  private constructor(readonly minor: bigint) {}

  static parse(value: string): Money {
    if (!MONEY_PATTERN.test(value)) throw new Error("Money must be a positive decimal string with at most 6 fraction digits");
    const [whole, fraction = ""] = value.split(".");
    return new Money(BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, "0")));
  }

  add(other: Money): Money { return new Money(this.minor + other.minor); }
  subtract(other: Money): Money { return new Money(this.minor - other.minor); }
  equals(other: Money): boolean { return this.minor === other.minor; }
  isPositive(): boolean { return this.minor > 0n; }

  /**
   * Splits into `count` equal shares, truncated to whole minor units, with the
   * leftover remainder (always smaller than `count` minor units) added to the
   * last share so the parts sum back to the original exactly.
   */
  divideEvenly(count: number): Money[] {
    const divisor = BigInt(count);
    const base = this.minor / divisor;
    const remainder = this.minor - base * divisor;
    return Array.from({ length: count }, (_, index) => new Money(index === count - 1 ? base + remainder : base));
  }

  /**
   * Like `divideEvenly`, but every share except the last is truncated to a whole
   * number of `fractionDigits` decimals (2 = kuruş) and the last share absorbs
   * the leftover, the way a bank splits an installment purchase: 6641.37 over 6
   * is 1106.89 five times and 1106.92 once, never a half-kuruş share.
   */
  divideEvenlyToUnit(count: number, fractionDigits = 2): Money[] {
    if (!Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > 6) {
      throw new Error("fractionDigits must be an integer between 0 and 6");
    }
    const unit = 10n ** BigInt(6 - fractionDigits);
    const divisor = BigInt(count);
    const base = (this.minor / divisor / unit) * unit;
    const last = this.minor - base * (divisor - 1n);
    return Array.from({ length: count }, (_, index) => new Money(index === count - 1 ? last : base));
  }
  toString(): string {
    const sign = this.minor < 0n ? "-" : "";
    const absolute = this.minor < 0n ? -this.minor : this.minor;
    const whole = absolute / 1_000_000n;
    const fraction = (absolute % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
    return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
  }
}

