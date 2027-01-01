import type { Signatures } from '../domain.ts';

// All prices are total gold, not unit prices. The core supplies identity and receipt IDs.
const wallet = ['cityGold', 'privateGold'] as const;
export const specs = {
  policy: {phase:'M4',wal:0,fields:{cityId:'city',policy:['develop','attack','defend','transport','manual']}},
  quote: {phase:'M4',wal:0,fields:{cityId:'city',chargeId:'id',wallet,purpose:[
    'recover','expedition','repair','supply','trade','reward','anonymousSpy','recommendation',
  ],baseGold:'positive'},optional:{toCityId:'city',toSeatId:'seat'}},
  cancel: {phase:'M4',wal:0,fields:{chargeId:'id'}},
  pay: {phase:'W0',wal:0,fields:{chargeId:'id'},optional:{amount:'positive'}},
  fundBank: {phase:'M4',wal:0,fields:{cityId:'city',amount:'positive'}},
  borrow: {phase:'M4',wal:0,fields:{loanId:'id',cityId:'city',wallet,amount:'positive',
    cutoff:['beforePayment','afterPayment'],priority:['interestFirst','principalFirst']}},
  repay: {phase:'C2',wal:0,fields:{loanId:'id',amount:'positive'}},
  zone: {phase:'M4',wal:0,fields:{cityId:'city',theaterId:'id'}},
  migrate: {phase:'C2',wal:0,fields:{cityId:'city',toCityId:'city',persons:'positive'}},
  divertTax: {phase:'C2',wal:0,fields:{cityId:'city',caseId:'id',ratePermille:'positive'},optional:{sourceWeekIndex:'int'}},
  divertPay: {phase:'C2',wal:0,fields:{cityId:'city',caseId:'id',sourceVoucherId:'id',amount:'positive'}},
  falseReport: {phase:'C2',wal:0,fields:{unitId:'unit',claim:['troops','losses','quality']},optional:{ratePermille:'positive'}},
  returnLoot: {phase:'C2',wal:0,fields:{caseId:'id',assetId:['gold','grain'],amount:'positive'}},
  equip: {phase:'W0',wal:1,fields:{cityId:'city',unitId:'unit',gearId:'id'}},
  naval: {phase:'W0',wal:1,fields:{operation:'id',fleetId:'id'},optional:{targetId:'id'}},
  transferFleet: {phase:'W0',wal:1,fields:{unitId:'unit',targetUnitId:'unit'}},
  // Explicit trial configuration: node-based study, no implicit production rate or spy coefficients.
  techNode: {phase:'M4',wal:0,fields:{chainId:'id',nodeId:'id',baseCost:'positive',studyPerWeek:'positive',
    minLagWeeks:'positive',rollbackPermille:'positive',restudyPermille:'positive'},
    optional:{requires:'id',requires2:'id',requires3:'id',requires4:'id'}},
  study: {phase:'M4',wal:0,fields:{nodeId:'id',method:['original','imitate','artisan','trade','spy','fragment']},
    optional:{sourceFactionId:'faction',sourceId:'id'}},
} as const satisfies Signatures;
