import type {Signatures} from '../domain.ts';

// The opponent identifies the W0 lock, not a free choice of target. Positions,
// terrain, command, aptitude and technique parameters never come from the order.
const movement={advance:'positive',techniqueId:'id'} as const;
export const specs={
  mode:{phase:'W0',wal:0,fields:{mode:['manual','auto']}},
  template:{phase:'W0',wal:1,fields:{unitId:'unit',operation:['attack','hold','technique','disable']},optional:movement},
  order:{phase:'W4',wal:1,fields:{unitId:'unit',targetUnitId:'unit',operation:['attack','hold','technique','withdraw']},optional:movement},
} as const satisfies Signatures;
