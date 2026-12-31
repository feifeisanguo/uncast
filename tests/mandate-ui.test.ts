import { expect, test } from 'bun:test';
import { useMandate } from '../web/composables/useMandate.ts';
import { validMandate, type MandateView, type ResponseChoice } from '../web/mandate.ts';

const windowId = '01234567-89ab-4cde-8012-3456789abcde';
const pending: MandateView = {
  windowId, identity: { name: '刘辟', role: 'general', specialty: '农业', aspiration: '武术师范' },
  order: { issuer: '张角', target: '巨鹿' }, status: 'pending', actions: ['obey', 'petition', 'refuse'], result: null,
};
const fresh = { ...pending, windowId: '01234567-89ab-4cde-8012-3456789abcdf' };
const frozen: MandateView = { ...pending, status: 'frozen', actions: [] };
function answered(choice: ResponseChoice): MandateView {
  return { ...pending, status: 'answered', actions: [], result: { choice, remaining: 1, troops: choice === 'obey' ? 100 : null } };
}

type Call = [string, object | undefined];
// Queue only replies, never expected operations: an unexpected write must show up in the log.
function desk(...replies: unknown[]) {
  const calls: Call[] = [];
  const ui = useMandate(async (operation, body) => {
    calls.push([operation, body]);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return { ...ui, calls };
}
const read: Call = ['view', undefined];
const submit: Call = ['answer', { windowId, choice: 'obey' }];

test('mandate v1: local schema closes each request, response and nested record', async () => {
  const schema = await Bun.file('web/mandate.schema.json').json();
  expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  expect(schema.$id).toBe('urn:uncast:local-web:mandate:1');
  const defs = schema.$defs;
  expect(schema.oneOf).toEqual(['view', 'error', 'answer', 'restart', 'new'].map(key => ({ $ref: `#/$defs/${key}` })));
  for (const [key, fields] of Object.entries({
    view: Object.keys(pending), identity: Object.keys(pending.identity), order: Object.keys(pending.order),
    result: ['choice', 'remaining', 'troops'], error: ['error'], answer: ['windowId', 'choice'], restart: ['windowId'],
  })) {
    const shape = defs[key];
    expect(shape.type).toBe('object');
    expect(shape.additionalProperties).toBeFalse();
    expect(Object.keys(shape.properties).sort()).toEqual(fields.sort());
    expect([...shape.required].sort()).toEqual(fields);
  }
  expect(defs.new).toMatchObject({ type: 'object', maxProperties: 0, additionalProperties: false });
  expect(defs.choice.enum).toEqual(pending.actions);
  expect(defs.count).toEqual({ type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
  expect(defs.view.properties.actions.enum).toEqual([pending.actions, []]);
  expect(defs.view.properties.status.enum).toEqual(['pending', 'answered', 'frozen']);
});

test('VIEW-001: incomplete, extended or internally contradictory records are not displayable', () => {
  const done = answered('obey');
  for (const view of [pending, frozen, done, answered('petition'), answered('refuse')]) expect(validMandate(view)).toBeTrue();
  for (const key of Object.keys(done)) {
    const copy = { ...done };
    Reflect.deleteProperty(copy, key);
    expect(validMandate(copy)).toBeFalse();
  }
  for (const key of ['identity', 'order', 'result'] as const) {
    const record = done[key]!;
    expect(validMandate({ ...done, [key]: { ...record, extra: 1 } })).toBeFalse();
    for (const field of Object.keys(record)) {
      const copy = { ...record };
      Reflect.deleteProperty(copy, field);
      expect(validMandate({ ...done, [key]: copy })).toBeFalse();
    }
  }
  for (const bad of [null, [], { ...done, seatId: 'liuPi' }, { ...pending, windowId: windowId.toUpperCase() },
    { ...pending, windowId: windowId.replace('-4', '-1') }, { ...pending, identity: { ...pending.identity, role: 'ruler' } },
    { ...pending, order: { ...pending.order, target: '邺' } }, { ...pending, result: done.result },
    { ...pending, actions: [] }, { ...pending, actions: ['petition', 'obey', 'refuse'] },
    { ...pending, actions: ['obey', 'obey', 'refuse'] }, { ...done, actions: pending.actions }, { ...done, result: null },
    { ...frozen, result: done.result }, { ...frozen, actions: pending.actions }, { ...frozen, status: 'expired' }]) {
    expect(validMandate(bad)).toBeFalse();
  }
  for (const patch of [{ choice: 'unknown' }, { choice: 'petition' }, { choice: 'refuse', troops: 0 }, { troops: null },
    ...[-1, 0.5, Number.MAX_SAFE_INTEGER + 1, '1'].flatMap(value => [{ remaining: value }, { troops: value }])]) {
    expect(validMandate({ ...done, result: { ...done.result, ...patch } })).toBeFalse();
  }
});

for (const choice of pending.actions) test(`mandate: ${choice} needs confirmation; the next confirmation restarts once`, async () => {
  const reply = Promise.withResolvers<MandateView>();
  const ui = desk(pending, reply.promise, fresh);
  ui.choose(choice);
  await ui.confirm();
  expect(ui.calls).toEqual([]);
  await ui.refresh();
  expect(ui.writable.value).toBeTrue();
  await ui.confirm();
  ui.choose('refuse');
  ui.choose(choice);
  expect(ui.draft.value).toStrictEqual({ windowId, choice });
  expect(ui.calls).toStrictEqual([read]);
  const sending = ui.confirm();
  expect(ui.busy.value).toBeTrue();
  expect(ui.writable.value).toBeFalse();
  ui.choose(choice === 'obey' ? 'petition' : 'obey');
  await ui.confirm();
  await ui.refresh();
  expect(ui.view.value?.result).toBeNull();
  reply.resolve(answered(choice));
  await sending;
  expect(ui.view.value).toStrictEqual(answered(choice));
  expect(ui.error.value).toBe('');
  expect(ui.draft.value).toBeUndefined();
  expect(ui.writable.value).toBeFalse();
  ui.choose('petition');
  expect(ui.draft.value).toBeUndefined();
  const calls: Call[] = [read, ['answer', { windowId, choice }]];
  expect(ui.calls).toStrictEqual(calls);
  await Promise.all([ui.confirm(), ui.confirm()]);
  expect(ui.calls).toStrictEqual([...calls, ['restart', { windowId }]]);
  expect(ui.view.value).toStrictEqual(fresh);
  expect(ui.writable.value).toBeTrue();
  expect(ui.draft.value).toBeUndefined();
});

test('mandate: lost answer locks edits; recovery only reads, even when a read also fails', async () => {
  for (const current of [pending, answered('obey'), answered('refuse'), frozen, fresh]) {
    const ui = desk(pending, Error('lost'), Error('offline'), current);
    await ui.refresh();
    ui.choose('obey');
    await ui.confirm();
    expect(ui.busy.value).toBeFalse();
    expect(ui.error.value).toContain('不会自动重发');
    expect(ui.writable.value).toBeFalse();
    ui.choose('refuse');
    await ui.confirm();
    expect(ui.view.value).toStrictEqual(pending);
    expect(ui.draft.value).toStrictEqual({ windowId, choice: 'obey' });
    await ui.refresh();
    expect(ui.error.value).not.toBe('');
    await ui.confirm();
    await ui.refresh();
    expect(ui.calls).toStrictEqual([read, submit, read, read]);
    expect(ui.error.value).toBe('');
    expect(ui.view.value).toStrictEqual(current);
    expect(ui.writable.value).toBe(current.status === 'pending');
    if (current === pending) expect(ui.draft.value).toStrictEqual({ windowId, choice: 'obey' });
    else expect(ui.draft.value).toBeUndefined();
    if (current === frozen || current === fresh) {
      ui.choose('refuse');
      if (current === frozen) await ui.confirm();
      expect(ui.calls).toStrictEqual([read, submit, read, read]);
    }
  }
});

test('mandate: same-window wrong choice, old window, incomplete or frozen replies cannot confirm an answer', async () => {
  const done = answered('obey');
  for (const bad of [pending, frozen, answered('petition'), { ...done, windowId: fresh.windowId },
    { ...done, result: { ...done.result, troops: null } }, { ...done, trace: [] }]) {
    const ui = desk(pending, bad, done);
    await ui.refresh();
    ui.choose('obey');
    await ui.confirm();
    expect(ui.error.value).not.toBe('');
    expect(ui.view.value).toStrictEqual(pending);
    expect(ui.writable.value).toBeFalse();
    await ui.confirm();
    await ui.refresh();
    expect(ui.calls).toStrictEqual([read, submit, read]);
    expect(ui.view.value).toStrictEqual(done);
    expect(ui.error.value).toBe('');
  }
});

test('mandate: a lost restart, same ID or a non-pending reply cannot replace the last confirmed record', async () => {
  const done = answered('petition');
  for (const bad of [Error('lost'), pending, done, { ...done, windowId: fresh.windowId }, { ...frozen, windowId: fresh.windowId }]) {
    const ui = desk(done, bad, fresh);
    await ui.refresh();
    await ui.confirm();
    expect(ui.error.value).not.toBe('');
    expect(ui.view.value).toStrictEqual(done);
    expect(ui.writable.value).toBeFalse();
    await ui.confirm();
    await ui.refresh();
    expect(ui.calls).toStrictEqual([read, ['restart', { windowId }], read]);
    expect(ui.view.value).toStrictEqual(fresh);
    expect(ui.error.value).toBe('');
  }
});

test('mandate: recovery can verify the original receipt after a lost restart, never a partial replacement', async () => {
  const done = answered('obey');
  const ui = desk(done, Error('lost'), { ...done, result: { choice: 'obey', remaining: 1 } }, done);
  await ui.refresh();
  await ui.confirm();
  await ui.refresh();
  expect(ui.error.value).not.toBe('');
  expect(ui.view.value).toStrictEqual(done);
  expect(ui.writable.value).toBeFalse();
  await ui.confirm();
  await ui.refresh();
  expect(ui.calls).toStrictEqual([read, ['restart', { windowId }], read, read]);
  expect(ui.error.value).toBe('');
  expect(ui.view.value).toStrictEqual(done);
  expect(ui.writable.value).toBeFalse();
});

test('mandate: expiration clears drafts and results; a new desk requires explicit confirmation with {}', async () => {
  for (const old of [pending, answered('refuse')]) {
    const ui = desk(old, 'expired', fresh);
    await ui.refresh();
    ui.choose('obey');
    await ui.confirm();
    expect(ui.expired.value).toBeTrue();
    expect(ui.writable.value).toBeFalse();
    expect(ui.view.value).toBeUndefined();
    ui.choose('refuse');
    expect(ui.draft.value).toBeUndefined();
    const calls: Call[] = [read, old === pending ? submit : ['restart', { windowId }]];
    expect(ui.calls).toStrictEqual(calls);
    await Promise.all([ui.confirm(), ui.confirm()]);
    expect(ui.calls).toStrictEqual([...calls, ['new', {}]]);
    expect(ui.expired.value).toBeFalse();
    expect(ui.view.value).toStrictEqual(fresh);
    expect(ui.draft.value).toBeUndefined();
  }
});

test('mandate: lost restart never rewinds or changes an already published answer in place', async () => {
  const done = answered('obey');
  for (const stale of [pending, frozen, answered('petition'),
    { ...done, result: { ...done.result, troops: 99 } }, { ...done, result: { ...done.result, remaining: 0 } }]) {
    const ui = desk(done, Error('lost'), stale, done);
    await ui.refresh();
    await ui.confirm();
    await ui.refresh();
    expect(ui.error.value).not.toBe('');
    expect(ui.view.value).toStrictEqual(done);
    expect(ui.writable.value).toBeFalse();
    await ui.refresh();
    expect(ui.error.value).toBe('');
    expect(ui.calls).toStrictEqual([read, ['restart', { windowId }], read, read]);
  }
});

test('mandate: a new desk can never reopen a known expired window, even via recovery', async () => {
  const ui = desk(pending, 'expired', pending, pending, fresh);
  await ui.refresh();
  ui.choose('obey');
  await ui.confirm();
  await ui.confirm();
  expect(ui.error.value).not.toBe('');
  await ui.refresh();
  expect(ui.view.value).toBeUndefined();
  expect(ui.writable.value).toBeFalse();
  await ui.refresh();
  expect(ui.view.value).toStrictEqual(fresh);
});

test('mandate: expiry during recovery and a stale new response never restore the old result', async () => {
  const ui = desk(pending, Error('lost'), 'expired', answered('obey'), fresh);
  await ui.refresh();
  ui.choose('obey');
  await ui.confirm();
  await ui.refresh();
  expect(ui.expired.value).toBeTrue();
  expect(ui.view.value).toBeUndefined();
  expect(ui.draft.value).toBeUndefined();
  await ui.confirm();
  expect(ui.error.value).not.toBe('');
  expect(ui.view.value).toBeUndefined();
  await ui.confirm();
  await ui.refresh();
  expect(ui.calls).toStrictEqual([read, submit, read, ['new', {}], read]);
  expect(ui.view.value).toStrictEqual(fresh);
  expect(ui.expired.value).toBeFalse();
});
