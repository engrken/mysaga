/**
 * Exact PHP money helpers. Keep values as decimal strings at every API boundary.
 * The current manual-billing contract is positive PHP amounts up to ₱10,000,000.00.
 */
const MAX_PHP_AMOUNT_CENTS = 1_000_000_000n;
const CANONICAL_MONEY = /^(0|[1-9][0-9]*)\.([0-9]{2})$/;

export function normalizePositivePhpAmount(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const input = value.trim();
  const match = /^(0|[1-9][0-9]{0,7})(?:\.([0-9]{1,2}))?$/.exec(input);
  if (!match) return null;

  const whole = BigInt(match[1]);
  const fraction = (match[2] ?? "").padEnd(2, "0");
  const cents = whole * 100n + BigInt(fraction || "0");
  if (cents <= 0n || cents > MAX_PHP_AMOUNT_CENTS) return null;

  return `${whole.toString()}.${fraction}`;
}

function toCents(value: string): bigint {
  const match = CANONICAL_MONEY.exec(value);
  if (!match) throw new TypeError("Expected a canonical two-decimal PHP amount.");
  return BigInt(match[1]) * 100n + BigInt(match[2]);
}

export function addPhpAmounts(values: readonly (string | null | undefined)[]): string {
  const total = values.reduce<bigint>((sum, value) => sum + (value ? toCents(value) : 0n), 0n);
  return `${(total / 100n).toString()}.${(total % 100n).toString().padStart(2, "0")}`;
}

/** Display-only formatter: BigInt groups the whole pesos without floating-point conversion. */
export function formatPhpAmount(value: string): string {
  const match = CANONICAL_MONEY.exec(value);
  if (!match) throw new TypeError("Expected a canonical two-decimal PHP amount.");
  const whole = new Intl.NumberFormat("en-PH").format(BigInt(match[1]));
  return `₱${whole}.${match[2]}`;
}
