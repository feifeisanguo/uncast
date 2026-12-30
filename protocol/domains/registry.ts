import type {Signatures} from '../domain.ts';

const troopType=['spear','halberd','cavalry','crossbow'] as const;
// Targets are existing formations, including empty slots. No client-supplied batch IDs or history.
export const specs={
  split:{phase:'W0',wal:1,fields:{unitId:'unit',targetUnitId:'unit',amount:'positive'},optional:{troopType}},
  merge:{phase:'W0',wal:1,fields:{unitId:'unit',targetUnitId:'unit'}},
  retire:{phase:'W0',wal:1,fields:{unitId:'unit',amount:'positive'},optional:{troopType}},
  identifyDeserters:{phase:'W0',wal:1,fields:{unitId:'unit',cityId:'city',amount:'positive'}},
} satisfies Signatures;
