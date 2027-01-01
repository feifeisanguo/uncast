import type { Choice, Front, Gazette, PickOrder } from '../campaign.ts';

export const stages = {
  month: '月令', week: '周令', battle: '战术', choice: '命途',
  waiting: '等待裁定', paused: '暂停', end: '终局',
} as const;

export function dateLabel(atlas: Gazette, week: number) {
  const month = atlas.month - 1 + Math.floor(week / 4);
  return (atlas.year + Math.floor(month / 12)) + ' 年 ' + (month % 12 + 1) + ' 月 · 第 ' + (week % 4 + 1) + ' 周';
}

export function clockLabel(seconds: number, multiplayer: boolean) {
  if (!multiplayer && seconds === 0) return '不限时';
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
}

export function initialAmount(c: Choice) {
  return c.amount ?? c.min ?? c.max;
}

export function validAmount(c: Choice, amount: number | undefined) {
  if (initialAmount(c) === undefined) return amount === undefined;
  if (amount === undefined || !Number.isSafeInteger(amount) || amount < 0) return false;
  if (c.min === undefined && c.max === undefined) return amount === c.amount;
  const { min = 0, max = Number.MAX_SAFE_INTEGER, step = 1 } = c;
  return [min,max,step].every(Number.isSafeInteger) && min >= 0 && step > 0
    && amount >= min && amount <= max && (amount - min) % step === 0;
}

export function quickAmounts(c: Choice) {
  const { min = 0, max, step = 1 } = c;
  const last = max === undefined ? undefined : max - (max - min) % step;
  return [...new Set([min, initialAmount(c), last])]
    .filter((n): n is number => n !== undefined && validAmount(c, n));
}

// Replacing an exclusive action keeps its original position in the request.
export function orderIndex(game: Front, orders: PickOrder[], c: Choice) {
  return orders.findIndex(o => {
    if (o.id === c.id || game.phase === 'choice') return true;
    const other = game.choices.find(a => a.id === o.id);
    if (c.group===other?.group && ['研习','生涯','家门'].includes(c.group))return true;
    if(c.fleet&&c.fleet===other?.fleet)return true;
    if (c.nominee && c.nominee===other?.nominee) return true;
    if (other && c.group!=='战术方针' && other.group!=='战术方针') {
      const reserved=[other.unit,other.recipient,other.teacher];
      if([c.unit,c.recipient,c.teacher].some(id=>id && reserved.includes(id)))return true;
    }
    if (c.unit && other?.unit === c.unit) return (c.group === '战术方针') === (other.group === '战术方针');
    return c.group === '内政' && !!c.city && other?.group === '内政' && other.city === c.city;
  });
}

export function orderLimit(game: Front) {
  return Math.min(game.limit, game.phase === 'choice' ? 1 : 32);
}

export function conflict(game: Front, orders: PickOrder[], c: Choice) {
  const other = orders[orderIndex(game, orders, c)];
  if (other?.id === c.id) return '已选';
  if (other && game.phase === 'choice') return '命途只能择一';
  if (other && c.group === '研习') return '本月已有研究项目';
  if (other) return c.unit ? '该部队已有命令' : '该城已有内政令';
  return orders.length >= orderLimit(game) ? '名额已满' : '';
}

export function retainOrders(game: Front, draft: PickOrder[]) {
  const kept: PickOrder[] = [];
  for (const item of draft) {
    const c = game.choices.find(a => a.id === item.id);
    if (c && !conflict(game, kept, c) && validAmount(c, item.amount)) kept.push(item);
  }
  return kept;
}

export function canEdit(game: Front) {
  return game.locked === false && typeof game.window === 'string' && !!game.window.trim()
    && Number.isSafeInteger(game.limit) && game.limit >= 0
    && ['month', 'week', 'battle', 'choice'].includes(game.phase);
}

export function describe(game: Front, c: Choice) {
  const city = (id: string) => game.cities.find(a => a.id === id)?.name ?? id;
  const unit = game.units.find(u => u.id === c.unit);
  const origin = c.city ?? unit?.city;
  const route = [origin, c.target].filter((v): v is string => !!v).map(city).join(' → ');
  const recipient = c.recipient && game.units.find(u=>u.id===c.recipient);
  const action = recipient ? `调舰 → ${recipient.name}` : c.name;
  return [unit?.name, route, action].filter(Boolean).join(' · ');
}

export function supply(details: Front['cities'][number]['details']) {
  if (!details) return { color:'#6d685b', mark:'?', title:'未获情报' };
  if (details.shortage) return { color:'#983924', mark:'欠', title:'欠付' };
  if (details.grain === 0) return { color:'#77591c', mark:'空', title:'空仓' };
  return { color:'#23544b', mark:'粮', title:'存粮 ' + details.grain };
}

export function reportsFor(game: Front, category: string, query: string) {
  return game.reports.filter(r => (!category || r.category === category) && r.text.includes(query.trim()))
    .sort((a, b) => b.week - a.week);
}
