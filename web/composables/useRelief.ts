import { computed, getCurrentInstance, provide, ref, shallowRef, type InjectionKey, type Ref } from 'vue';
import type { ReliefOrder, ReliefRecovery, ReliefRestart, ReliefView, WeekReport } from '../contract.ts';
import { checkRecovery, checkView, readPending, sameReport, sameView } from './checkView.ts';

export type Submission = { week: number; body: ReliefOrder | ReliefRestart; blocked?: boolean; reason?: string };

// Keep transient feedback scoped to this desk, outside the host view and request body.
export const deskFeedback: InjectionKey<Readonly<Ref<string>>> = Symbol('deskFeedback');

export function rejectionMessage(code: string): string {
  switch (code) {
    case 'invalid': return '请求格式有误，未获准。请核对局势后重新拟令。';
    case 'INVALID_AMOUNT': return '调粮数量未获准。请核对最新上限，重新填写范围内的整数。';
    case 'denied': return '本席请求未获授权。请核对当前会话和局势。';
    case 'SESSION_EXPIRED': return '本席会话已失效，原局无法恢复。请确认是否另开新局。';
    case 'ID_CONFLICT': return '请求编号与原内容冲突，不能覆盖。请核对原回执和正式周报。';
    case 'WINDOW_CLOSED': return '原窗口已关闭，不能补交。请核对当前周次和正式记录。';
    case 'ORDER_FROZEN': return '本周输入已锁定，结果待核，不能改令。请查阅已发布的周报。';
    case 'INTERNAL_ERROR': return '服务内部出错，结果尚未确认。请先核对局势和正式记录。';
    default: return '请求未获准，原因不明。请核对局势和正式记录。';
  }
}

export function week(n: number): string {
  return `第${'〇一二三四'[n]}周`;
}

export function description(body: ReliefOrder | ReliefRestart): string {
  if (!('id' in body)) return '另开新局';
  return body.amount === null ? '维持现状 · 不发新令' : `A 城 → C 城 · 调粮 ${body.amount}`;
}

export function stock(view: ReliefView, id: string): number | undefined {
  return view.cities.find(city => city.id === id)?.grain;
}

export function canSend(view: ReliefView): boolean {
  return !view.closed && !view.frozen && view.duty.actions.includes('sendGrain') && view.maxAmount > 0 &&
    stock(view, 'A') !== undefined && stock(view, 'C') !== undefined;
}

export function canMaintain(view: ReliefView): boolean {
  return !view.closed && !view.frozen && view.duty.actions.includes('maintain');
}

function canDraft(view: ReliefView, amount: number | null): boolean {
  return amount === null ? canMaintain(view) :
    canSend(view) && Number.isSafeInteger(amount) && amount >= 1 && amount <= view.maxAmount;
}

function canSubmit(view: ReliefView, { week, body }: Submission): boolean {
  return !view.frozen && view.week === week && view.windowId === body.windowId &&
    ('id' in body ? canDraft(view, body.amount) : view.closed);
}

export class Rejection extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(rejectionMessage(code));
  }
}

async function api(path: string, body?: object): Promise<unknown> {
  const response = await fetch(`/api/${path}`, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const data: unknown = await response.json();
  if (!response.ok) {
    if (data && typeof data === 'object' && 'error' in data && typeof data.error === 'string') {
      throw new Rejection(data.error, response.status);
    }
    throw new Error();
  }
  return data;
}

const request = (body?: ReliefOrder | ReliefRestart) => api(!body ? 'view' : 'id' in body ? 'order' : 'restart', body);
type Lookup = (body: ReliefOrder | ReliefRestart) => Promise<ReliefRecovery>;
interface TabStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const storageKey = 'uncast.relief.pending.v1';
const unknownResult = '原请求结果未知。请核对正式记录，不可重发或另拟。';

function tabStorage(): TabStorage | undefined {
  try { return globalThis.sessionStorage; } catch { return undefined; }
}

function matches(original: Submission, row: WeekReport | undefined): boolean {
  return !!row && row.week === original.week && 'id' in original.body &&
    (original.body.amount === null ? row.order === 'maintain' : row.order === 'sent' || row.order === 'rejected');
}

export function useRelief(
  send: typeof request = request,
  lookup: Lookup | undefined = send === request ? body => api('receipt', body) as Promise<ReliefRecovery> : undefined,
  fresh: (() => Promise<unknown>) | undefined = send === request ? () => api('new', {}) : undefined,
  storage: TabStorage | undefined = send === request ? tabStorage() : undefined,
) {
  const view = shallowRef<ReliefView>();
  const selected = ref('C');
  const editing = ref(false);
  const draft = shallowRef<ReliefOrder>();
  const pending = shallowRef<Submission>();
  const expired = ref(false);
  // Do not put a previous page's private order into the desk before checking the window.
  let restored: Submission | undefined;
  let loaded = false;
  function loadPending(): void {
    if (loaded) return;
    const saved = storage?.getItem(storageKey);
    if (saved != null) restored = readPending(JSON.parse(saved));
    loaded = true;
  }

  function remember(original?: Submission, keepPrivate = false): void {
    restored = keepPrivate ? original : undefined;
    pending.value = keepPrivate ? undefined : original;
    try {
      if (!original) storage?.removeItem(storageKey);
      else storage?.setItem(storageKey, JSON.stringify({
        week: original.week, body: original.body, blocked: !!original.blocked,
      }));
    } catch {
      // Keep the in-memory lock even if the tab's storage quota is exhausted.
      failure.value = '此页无法保存核对状态，请勿刷新或关闭页面。';
    }
  }

  const activity = ref('');
  const busy = computed(() => !!activity.value);
  const unavailable = ref(true);
  const notice = ref('正在查阅本席记录…');
  const failure = ref('');
  const feedback = computed(() => activity.value || [failure.value, pending.value?.reason].filter(Boolean).join(' '));
  if (getCurrentInstance()) provide(deskFeedback, feedback);

  const review = computed<Submission | undefined>(() => {
    const v = view.value;
    if (!v || unavailable.value || v.frozen || editing.value || pending.value?.blocked) return;
    if (pending.value) return canSubmit(v, pending.value) ? pending.value : undefined;
    if (v.closed) return { week: v.week, body: { windowId: v.windowId } };
    if (draft.value && draft.value.windowId === v.windowId && canDraft(v, draft.value.amount)) {
      return { week: v.week, body: draft.value };
    }
  });

  function stage(amount: number | null): void {
    const v = view.value;
    if (!v || busy.value || unavailable.value || pending.value || !canDraft(v, amount)) return;
    if (amount === null ? editing.value || draft.value : !editing.value) return;
    failure.value = '';
    draft.value = { id: crypto.randomUUID(), windowId: v.windowId, amount };
    editing.value = false;
  }

  function publish(next: ReliefView, message: string): void {
    const previous = view.value;
    // A window id alone does not prove that its choices or facts stayed the same.
    if ((draft.value || editing.value) && (!previous || !sameView(previous, next) ||
        (editing.value && !canSend(next)) || (draft.value && !canDraft(next, draft.value.amount)))) {
      draft.value = undefined;
      editing.value = false;
      message += ' 原草稿失效，请按新局势重新核对。';
    }
    if (stock(next, selected.value) === undefined || (previous?.windowId !== next.windowId && next.week === 1)) selected.value = 'C';
    view.value = next;
    unavailable.value = !!restored || !!pending.value?.blocked;
    if (next.frozen) message += ' 本局已冻结，请查看最近发布的记录。';
    else if (pending.value && !pending.value.blocked) message += ' 仍在原窗口，结果未知，未自动重发。';
    notice.value = [failure.value, pending.value?.reason, message.trim()].filter(Boolean).join(' ');
  }

  function finish(next: ReliefView, original: Submission, recovered: boolean): void {
    remember();
    selected.value = 'C';
    if (!('id' in original.body)) {
      publish(next, recovered ? '已核实原请求已另开新局。' : '新局已开。');
      return;
    }
    const label = week(original.week);
    if (next.reports[original.week - 1]?.order === 'rejected') failure.value = `${label}调粮未获准，请查看周报。`;
    publish(next, recovered ? `已核实原请求与${label}周报。` : `${label}周报已发布。${next.closed ? '本月已结，请查看月报。' : ''}`);
  }

  async function reconcile(current: ReliefView, message = ''): Promise<void> {
    const original = pending.value ?? restored;
    if (!original) return publish(current, message);
    const body = original.body;
    if (!original.blocked && canSubmit(current, original) && (!view.value || sameView(current, view.value))) {
      remember(original);
      return publish(current, message);
    }

    // A different window is not proof. Keep a restored order private until its binding is known.
    const blocked = { ...original, blocked: true, reason: original.reason ?? unknownResult };
    if (restored || current.week === 1 && current.windowId !== body.windowId) {
      remember(blocked, true);
      failure.value = unknownResult;
    } else {
      remember(blocked);
    }
    publish(current, message);
    if (!lookup) return;
    activity.value = notice.value = '正在查证原请求回执…';
    const { view: latest, receipt, restarted } = checkRecovery(await lookup(body));
    const row = latest.reports[original.week - 1];
    // A racing publication between the two reads needs another check, not a guessed association.
    if (latest.windowId === body.windowId || !sameView(latest, current)) return;
    if ('id' in body ? !restarted && receipt && row && matches(original, row) && sameReport(receipt, row)
      : restarted && receipt === null) {
      failure.value = '';
      finish(latest, original, true);
    }
  }

  function failed(error: unknown): void {
    unavailable.value = true;
    if (error instanceof Rejection && (error.code === 'denied' || error.code === 'SESSION_EXPIRED')) {
      expired.value = error.code === 'SESSION_EXPIRED' && error.status === 410;
      view.value = undefined;
      draft.value = undefined;
      editing.value = false;
      selected.value = 'C';
      restored = pending.value ?? restored;
      pending.value = undefined;
    }
    const reason = error instanceof Rejection ? error.message : '无法核对局势，请重试核对。';
    failure.value = [failure.value, reason].filter(Boolean).join(' ');
    notice.value = `${pending.value || restored ? '提交结果未知。' : ''}${failure.value}${view.value ? '下方为上次记录。' : ''}`;
  }

  async function sync(message = ''): Promise<void> {
    activity.value = notice.value = '正在核对周次与窗口…';
    try {
      const current = checkView(await send());
      loadPending();
      await reconcile(current, message);
    } catch (error) {
      failed(error);
    }
  }

  async function startFresh(): Promise<void> {
    if (!expired.value || busy.value || !fresh) return;
    failure.value = '';
    activity.value = notice.value = '正在另开新局…';
    try {
      const next = checkView(await fresh());
      if (next.week !== 1 || next.frozen) throw new Error();
      remember();
      loaded = true;
      editing.value = false;
      draft.value = undefined;
      selected.value = 'C';
      expired.value = false;
      publish(next, '新局已开。');
    } catch (error) {
      failed(error);
      expired.value = true;
    } finally {
      activity.value = '';
    }
  }

  async function refresh(): Promise<void> {
    if (busy.value || expired.value) return;
    failure.value = '';
    try {
      await sync(view.value ? '已核对本席局势。' : '');
    } finally {
      activity.value = '';
    }
  }

  async function submit(): Promise<void> {
    const v = view.value;
    const original = review.value;
    if (busy.value || !v || !original || !canSubmit(v, original)) return;
    failure.value = '';
    activity.value = notice.value = '复核中 · 正在核对原窗口和库存…';
    let posted = false;
    try {
      const current = checkView(await send());
      if (!canSubmit(current, original) || !sameView(current, v)) {
        failure.value = '局势已变化，本次未提交。请重新核对。';
        await reconcile(current);
        return;
      }
      // Save before the POST: a reload can interrupt even the first await.
      remember(original);
      draft.value = undefined;
      activity.value = notice.value = '提交中 · 正在等待回执…';
      posted = true;
      const response = await send(original.body);
      // Subsequent validation/lookup failures are not refusals of this POST.
      const next = checkView(response);
      if (next.windowId !== original.body.windowId && !next.frozen &&
          (v.closed ? next.week === 1 : matches(original, next.reports[original.week - 1]))) {
        finish(next, original, false);
      } else {
        try { await reconcile(next); } catch (error) { failed(error); }
      }
    } catch (error) {
      if (!posted || error instanceof Rejection && (error.code === 'SESSION_EXPIRED' || error.code === 'denied')) {
        if (!posted) failure.value = '复核中断，本次未提交。';
        failed(error);
        return;
      }
      if (error instanceof Rejection) {
        // Only a definite refusal before locking releases the draft slot.
        if (error.code === 'ID_CONFLICT' || error.code === 'ORDER_FROZEN' || error.code === 'WINDOW_CLOSED') {
          remember({ ...original, blocked: true, reason: error.message });
        } else {
          failure.value = error.message;
          if (error.status === 400 && (error.code === 'invalid' || error.code === 'INVALID_AMOUNT')) remember();
        }
      }
      await sync();
    } finally {
      activity.value = '';
    }
  }

  return { view, selected, editing, draft, pending, review, busy, unavailable, expired, notice, feedback, stage, refresh, submit, startFresh };
}
