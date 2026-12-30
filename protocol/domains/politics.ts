import type {Signatures} from '../domain.ts';

// Trial selection is faction-wide, locked at genesis M0. No client supplies a
// price, an approval, the result of an investigation or another seat's vote.
const chargeFields = {
  caseId:'id',targetSeatId:'seat',charge:['fraud','spy','disobedience','collusion','corruption','lostCity'],
  evidenceId:'id',sanction:['reprimand','restrict','demote','imprison','execute'],
} as const;
export const specs = {
  enableTrial:{phase:'M0',wal:0,fields:{regime:['monarchy','council','military'],reserveGrant:'positive'},
    optional:{adviserBonus:'score',institutionBonus:'score',governmentClarity:'score',commanderId:'seat'}},
  plan:{phase:'W0',wal:1,fields:{planId:'id',operation:['create','edit','disable']},optional:{unitId:'unit',templateId:'id'}},
  redirect:{phase:'W0',wal:1,fields:{unitId:'unit',planId:'id'}},
  propose:{phase:'W0',wal:1,fields:{motionId:'id',topic:['appointment','dismissal','transfer','pacify'],cityId:'city'},optional:{targetSeatId:'seat'}},
  vote:{phase:'M4',wal:0,fields:{motionId:'id',choice:['yes','no','abstain']}},
  appoint:{phase:'M4',wal:0,fields:{targetSeatId:'seat',cityId:'city'},optional:{motionId:'id'}},
  dismiss:{phase:'M4',wal:0,fields:{targetSeatId:'seat'},optional:{motionId:'id'}},
  command:{phase:'M4',wal:0,fields:{orderId:'id',targetSeatId:'seat',unitId:'unit'},optional:{motionId:'id'}},
  answer:{phase:'W0',wal:1,fields:{orderId:'id',response:['obey','petition','refuse']}},
  endorse:{phase:'W0',wal:0,fields:chargeFields},
  impeach:{phase:'W0',wal:1,fields:chargeFields},
  reward:{phase:'W0',wal:1,fields:{chargeId:'id',cityId:'city'}},
  pacify:{phase:'W0',wal:1,fields:{cityId:'city'},optional:{motionId:'id'}},
} satisfies Signatures;
