import type { Choice, Front, Gazette } from '../campaign.ts';
import { roadKey } from './cartography.ts';

// The UI may join public names and strokes to a quoted path. It must never fill gaps.
export function previewRoute(choice: Choice | undefined, game: Front, atlas: Gazette) {
  const quote = choice?.itinerary;
  if (!choice || !quote || game.phase !== 'week' || game.locked || !Number.isSafeInteger(quote.weeks) || quote.weeks < 1) return;
  const ids = quote.cities;
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > atlas.cities.length || new Set(ids).size !== ids.length ||
      ids[0] !== choice.city || ids.at(-1) !== choice.target) return;
  const names = new Map(game.cities.map(c => [c.id, c.name]));
  const roads = new Set(atlas.roads.map(([a,b]) => roadKey(a,b)));
  if (!ids.every(id => names.has(id))) return;
  const keys = ids.slice(1).map((id,i) => roadKey(ids[i]!,id));
  if (!keys.every(key => roads.has(key))) return;
  const text = ids.map(id => names.get(id)).join(' → ');
  return { keys, text, weeks:quote.weeks, label:`${choice.name} · ${text} · 路径成本 ${quote.weeks}` };
}
