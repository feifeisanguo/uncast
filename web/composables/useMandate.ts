import { computed, ref, shallowRef } from 'vue';
import { validMandate, type MandateView, type MandateAnswer, type ResponseChoice } from '../mandate.ts';

type Operation = 'view' | 'answer' | 'restart' | 'new';
async function request(operation: Operation, body?: object): Promise<unknown> {
  const response = await fetch(`/api/mandate/${operation}`, {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (response.status === 410) return 'expired';
  if (!response.ok) throw Error('MANDATE_UNAVAILABLE');
  return response.json();
}

export function useMandate(send = request) {
  const view = shallowRef<MandateView>();
  const draft = shallowRef<MandateAnswer>();
  const busy = ref(false), expired = ref(false), error = ref('');
  const writable = computed(() => !busy.value && !expired.value && !error.value && view.value?.status === 'pending');
  // Closing or expiring a desk revokes its window, not the player's future ability to start a new one.
  let expiredWindow: string | undefined;
  function choose(choice: ResponseChoice) {
    const v = view.value;
    if (writable.value && v?.actions.includes(choice)) draft.value = { windowId: v.windowId, choice };
  }
  async function execute(op: Operation, body?: object) {
    if (busy.value) return;
    busy.value = true;
    error.value = '';
    try {
      const next = await send(op, body);
      const prior = view.value;
      if (next === 'expired') {
        expiredWindow = prior?.windowId ?? expiredWindow;
        view.value = draft.value = undefined;
        expired.value = true;
        return;
      }
      if (!validMandate(next) || next.windowId === expiredWindow) throw Error('INCOMPLETE_VIEW');
      if (prior && prior.windowId === next.windowId && prior.status !== 'pending' &&
          (next.status !== prior.status || next.result?.choice !== prior.result?.choice ||
           next.result?.troops !== prior.result?.troops || next.result?.remaining !== prior.result?.remaining)) {
        throw Error('CHANGED_RECORD');
      }
      if (op === 'answer' && (next.windowId !== draft.value?.windowId || next.result?.choice !== draft.value.choice)) {
        throw Error('UNCONFIRMED_ANSWER');
      }
      if ((op === 'restart' || op === 'new') && (next.windowId === view.value?.windowId || next.status !== 'pending')) {
        throw Error('UNCONFIRMED_START');
      }
      if (next.windowId !== draft.value?.windowId || next.status !== 'pending') draft.value = undefined;
      view.value = next;
      expired.value = false;
    } catch {
      // The server binds one immutable decision to a window. Only a read can re-open the desk.
      error.value = op === 'view' ? '未取得完整的军令记录。' : '结果尚未确认，请核对原局。不会自动重发。';
    } finally {
      busy.value = false;
    }
  }
  const refresh = () => execute('view');
  function confirm() {
    if (busy.value || error.value) return;
    if (expired.value) return execute('new', {});
    const v = view.value;
    if (!v) return;
    if (v.status === 'answered') return execute('restart', { windowId: v.windowId });
    if (writable.value && draft.value?.windowId === v.windowId && v.actions.includes(draft.value.choice)) {
      return execute('answer', draft.value);
    }
  }
  return { view, draft, busy, expired, error, writable, choose, refresh, confirm };
}
