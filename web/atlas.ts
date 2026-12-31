// Browser contract for independent, read-only runs. No session or engine references.
export type ReplayId = 'ford' | 'reserve' | 'atlas';
export type ReplayPreset = 'standard' | 'heavy';
export interface ReplayCity {
  id: string;
  grain: number;
  gold: number;
  cityMorale: number;
  citySecurity: number;
  shortage: boolean;
  units: {troopCount: number; morale: number; deserted: number}[];
}
export interface ReplayFrame {
  phase: 'genesis' | 'week' | 'month';
  week: number;
  cities: ReplayCity[];
}
export interface Replay {
  id: ReplayId;
  preset: ReplayPreset;
  frames: ReplayFrame[];
}
