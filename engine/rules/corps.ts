import type { Ration, RationShare } from '../../protocol/model.ts';
import { compare } from '../core/canonical.ts';

// WAR-003: the frozen membership slice must partition this one ECO-005 receipt.
// No inventory, demand calculation or authority to reorder the ration lines.
export function summarizeCorps(
  members: Readonly<Record<string, readonly string[]>>,
  ration: Readonly<Omit<Ration, 'shares'>> & { readonly shares: readonly Readonly<RationShare>[] },
) {
  const remaining = new Map(ration.shares.map(share => [share.id, share]));
  if (remaining.size !== ration.shares.length) throw new RangeError('RATION_MISMATCH');
  const totals = Object.keys(members).sort(compare).map(forceId => {
    let needMilli = 0, paidMilli = 0;
    for (const id of members[forceId]!) {
      const share = remaining.get(id);
      if (!share) throw new RangeError('RATION_MISMATCH');
      remaining.delete(id);
      needMilli += share.needMilli;
      paidMilli += share.paidMilli;
    }
    if (!Number.isSafeInteger(needMilli) || !Number.isSafeInteger(paidMilli)) throw new RangeError('INTEGER_OVERFLOW');
    return { forceId, needMilli, paidMilli, shortfallMilli: needMilli - paidMilli };
  });
  if (remaining.size) throw new RangeError('RATION_MISMATCH');
  return totals;
}
