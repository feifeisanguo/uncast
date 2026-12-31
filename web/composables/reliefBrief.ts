import { computed } from 'vue';
import type { ReliefView } from '../contract.ts';
import { canMaintain, canSend, description, type useRelief } from './useRelief.ts';

export function fullWeeks(view: ReliefView): number | undefined {
  if (!view.closed) return;
  return view.reports.filter(row => row.paid === row.need).length;
}

// Destinations only: the desk owns editing and the existing sheet owns confirmation.
export function useReliefBrief(ui: ReturnType<typeof useRelief>) {
  return computed(() => {
    const view = ui.view.value;
    const latest = view?.reports.at(-1);
    const history = latest ? 'week' : null;
    if (ui.busy.value) return { phase: 'busy', title: '正在核对本席记录…', action: null } as const;
    if (ui.expired.value) return { phase: 'expired', title: '原局已失效，无法恢复', action: 'fresh' } as const;
    if (view?.frozen) return {
      phase: 'frozen', title: view.reports.length === 4 ? '第四周已发布，月末封账暂停' : '结算暂停，周令已锁定',
      action: history,
    } as const;
    if (!view || ui.unavailable.value || ui.pending.value?.blocked) return {
      phase: 'unavailable', title: ui.pending.value ? '原请求结果未知 · 只读' : view ? '上次记录 · 暂时只读' : '尚未取得本席记录',
      action: 'refresh',
    } as const;
    if (ui.pending.value) return {
      phase: 'pending', title: 'id' in ui.pending.value.body ? '原周令待核，不可另拟' : '另开新局结果待核',
      action: ui.review.value ? 'pending' : 'refresh',
    } as const;
    if (view.closed) return {
      phase: 'closed', title: `本月已结 · 守军足额 ${fullWeeks(view)} / ${view.reports.length} 周`, action: 'month',
    } as const;
    const send = canSend(view);
    const maintain = canMaintain(view);
    if (ui.editing.value && send) return { phase: 'editing', title: '正在填写调粮数量', action: 'quantity' } as const;
    const draft = ui.draft.value;
    if (draft && ui.review.value && (draft.amount === null ? maintain : send)) return {
      phase: 'draft', title: `${description(draft)} · 未送交`, action: 'draft',
    } as const;
    if (send) return { phase: 'open', title: maintain ? '本周调粮，还是维持现状？' : '本周可从 A 城调粮', action: 'edit' } as const;
    if (maintain) return { phase: 'open', title: '本周仅可维持现状', action: 'maintain' } as const;
    return { phase: 'readonly', title: '本席暂无可用周令', action: history } as const;
  });
}

export type ReliefBriefState = ReturnType<typeof useReliefBrief>['value'];
