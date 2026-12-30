import type { City, Unit } from '../../protocol/model.ts';
import { compare } from '../core/canonical.ts';

export type Control = {
  cityId: string;
  militaryControlId: string;
  administrationId: string;
  legalOwnerId: string;
  gateDurability: number;
  resistanceLeft: number | null;
};

function byCity(controls: Control[]): Control[] {
  controls.sort((a, b) => compare(a.cityId, b.cityId));
  for (let i = 1; i < controls.length; i++) {
    if (controls[i]!.cityId === controls[i - 1]!.cityId) throw Error('DUPLICATE_CITY_CONTROL');
  }
  return controls;
}

// WAR-001 / BTL-012: one shared gate per city, initialized only at genesis.
export function initControls(cities: readonly City[]): Control[] {
  return byCity(cities.map(city => {
    const defense = city.cityDefense ?? 0;
    if (!Number.isSafeInteger(defense) || defense < 0 || defense > 100) throw Error('INVALID_CITY_DEFENSE');
    return {
      cityId: city.id, militaryControlId: city.ownerId, administrationId: city.ownerId, legalOwnerId: city.ownerId,
      gateDurability: defense * 20, resistanceLeft: null,
    };
  }));
}

// WAR-005/007: the kernel calls once per city/W4 for an explicit assault, from the
// week after clearance. Only it sees all garrisons, locks and competing factions.
// This pair cannot establish presence by moving units or award a field victory.
export function siegeRound(
  previous: Control, city: City, attacker: Unit, defender: Unit, gateDamage: number,
): { control: Control; taken: boolean; stage: string } {
  if (!Number.isSafeInteger(gateDamage) || gateDamage < 0) throw Error('INVALID_GATE_DAMAGE');
  const control = { ...previous };
  if (city.cityDefense === undefined || city.id !== previous.cityId || defender.cityId !== city.id ||
      defender.ownerId !== previous.militaryControlId || defender.troopCount !== 0 ||
      attacker.id === defender.id || attacker.ownerId === previous.militaryControlId ||
      attacker.troopCount <= 0 || attacker.morale <= 0) {
    return { control, taken: false, stage: 'blocked' };
  }

  // A stale street counter must never authorize a takeover through a closed gate.
  const { gateDurability, resistanceLeft } = previous;
  if (!Number.isSafeInteger(gateDurability) || gateDurability < 0 ||
      (resistanceLeft !== null && (gateDurability !== 0 || !Number.isSafeInteger(resistanceLeft) || resistanceLeft < 0))) {
    throw Error('INVALID_ASSAULT_STATE');
  }

  // BTL-012: null means no street round has started, even for a zero-defense city.
  if (resistanceLeft === null) {
    control.gateDurability = Math.max(0, gateDurability - gateDamage);
    if (control.gateDurability > 0) return { control, taken: false, stage: 'gate' };
    control.resistanceLeft = Math.floor(city.cityMorale / 10);
    return { control, taken: false, stage: 'street' };
  }
  if (resistanceLeft > 0) {
    control.resistanceLeft = resistanceLeft - 1;
    return { control, taken: false, stage: 'street' };
  }

  // W5 proposal only. End this assault without repairing the gate for a recapture.
  control.militaryControlId = attacker.ownerId;
  control.resistanceLeft = null;
  return { control, taken: true, stage: 'taken' };
}

// WAR-010: C1 uses the final uncontested holder, not a sequence of transfers.
// This profile has no treaty overrides, separate appointments or interim holders.
export function settleControls(previous: readonly Control[]): Control[] {
  return byCity(previous.map(control => ({
    ...control, administrationId: control.militaryControlId, legalOwnerId: control.militaryControlId,
  })));
}
