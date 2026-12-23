// Score total for one enrollment. Pass/fail is only decided once every item is scored.
export function summarize(items: { max_score: number; score: number | null }[], passPct: number) {
  const done = items.filter((i) => i.score !== null && i.score !== undefined);
  const max = done.reduce((s, i) => s + i.max_score, 0);
  const pct = max ? Math.round((done.reduce((s, i) => s + i.score!, 0) / max) * 10000) / 100 : null;
  const complete = items.length > 0 && done.length === items.length;
  return { pct, complete, passed: complete && pct !== null ? pct >= passPct : null };
}
