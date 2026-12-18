/**
 * Offline planning estimate, not billing data or a live operation guard.
 * Use high-end rates and counts in the upper scenario; do not omit baseline,
 * metered traffic, retained resources, or rollback headroom.
 */
export function estimateBetaCost(plan) {
  const kinds = ["control", "database", "network", "runtime", "build", "logs", "storage", "transfer", "cleanup"];
  const cents = (amount) => {
    if (!Number.isFinite(amount) || amount < 0) throw new Error("Expected a finite nonnegative cost");
    const roundedUp = Math.ceil(amount * 100);
    if (!Number.isSafeInteger(roundedUp)) throw new Error("Cost exceeds safe precision");
    return roundedUp;
  };
  if (!plan || !Array.isArray(plan.lines) || !/^[a-z]{2}(?:-[a-z]+)+-\d+$/.test(plan.region ?? "") ||
      !Number.isSafeInteger(plan.ceilingCents) || plan.ceilingCents <= 0 ||
      !Number.isSafeInteger(plan.reserveCents) || plan.reserveCents <= 0) {
    throw new Error("Provide a region, positive USD ceiling and reserve in cents, and priced lines");
  }
  const seen = new Set();
  const covered = new Set();
  const lines = plan.lines.map(({ id, kind, quantity, rateUsd, evidence }) => {
    if (typeof id !== "string" || !id.trim() || seen.has(id) || !kinds.includes(kind) ||
        typeof evidence !== "string" || !evidence.trim() ||
        !Number.isFinite(quantity) || quantity < 0 || !Number.isFinite(rateUsd) || rateUsd < 0) {
      throw new Error("Each line needs a unique ID, category, explicit quantity, rate and pricing basis");
    }
    seen.add(id);
    covered.add(kind);
    return { id, kind, estimatedCents: cents(quantity * rateUsd) };
  });
  const missing = kinds.filter((kind) => !covered.has(kind));
  const totalCents = lines.reduce((sum, item) => sum + item.estimatedCents, plan.reserveCents);
  if (!Number.isSafeInteger(totalCents)) throw new Error("Total exceeds safe precision");
  return {
    region: plan.region,
    currency: "USD",
    ceilingCents: plan.ceilingCents,
    reserveCents: plan.reserveCents,
    totalCents,
    missing,
    lines,
    status: missing.length ? "incomplete" : totalCents > plan.ceilingCents ? "over-ceiling" : "within-estimate",
  };
}
