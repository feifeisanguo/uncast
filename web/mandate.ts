// Local two-week exercise only. These are public scenario labels, not a roster or a seat selector.
export const responses = ['obey', 'petition', 'refuse'] as const;
export type ResponseChoice = typeof responses[number];
export interface MandateView {
  windowId: string;
  identity: { name: '刘辟'; role: 'general'; specialty: '农业'; aspiration: '武术师范' };
  order: { issuer: '张角'; target: '巨鹿' };
  status: 'pending' | 'answered' | 'frozen';
  actions: readonly ResponseChoice[];
  result: { choice: ResponseChoice; remaining: number; troops: number | null } | null;
}
export interface MandateAnswer { windowId: string; choice: ResponseChoice }

export function isChoice(value: unknown): value is ResponseChoice {
  return responses.some(choice => choice === value);
}

function exact(x: unknown, keys: string[]): x is Record<string, unknown> {
  return !!x && typeof x === 'object' && !Array.isArray(x) &&
    Object.keys(x).length === keys.length && keys.every(key => Object.hasOwn(x, key));
}
function count(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
}

export function validMandate(v: unknown): v is MandateView {
  if (!exact(v, ['windowId', 'identity', 'order', 'status', 'actions', 'result']) ||
      typeof v.windowId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v.windowId) ||
      !exact(v.identity, ['name', 'role', 'specialty', 'aspiration']) || v.identity.name !== '刘辟' ||
      v.identity.role !== 'general' || v.identity.specialty !== '农业' || v.identity.aspiration !== '武术师范' ||
      !exact(v.order, ['issuer', 'target']) || v.order.issuer !== '张角' || v.order.target !== '巨鹿' ||
      !Array.isArray(v.actions)) return false;
  const actions = v.actions;
  if (v.status === 'pending') return v.result === null && actions.length === responses.length &&
    responses.every((choice, i) => actions[i] === choice);
  if (actions.length) return false;
  if (v.status === 'frozen') return v.result === null;
  const r = v.result;
  return v.status === 'answered' && exact(r, ['choice', 'remaining', 'troops']) && isChoice(r.choice) &&
    count(r.remaining) && (r.choice === 'obey' ? count(r.troops) : r.troops === null);
}
