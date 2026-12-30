import type {Signatures} from '../domain.ts';

const travel = {policy:['engage','evade','breakthrough']} as const;
export const specs = {
  march: {phase:'W0',wal:1,fields:{unitId:'unit',toCityId:'city'},optional:travel},
  reinforce: {phase:'W0',wal:1,fields:{unitId:'unit',targetUnitId:'unit'},optional:travel},
  intercept: {phase:'W0',wal:1,fields:{unitId:'unit',targetUnitId:'unit'}},
  siege: {phase:'W0',wal:1,fields:{unitId:'unit',cityId:'city',
    method:['assault','flood','fire','tunnel','blockade','persuade','insider','feint']},
    optional:{encirclement:'score',tunnelWeeks:'positive',experimentalBands:'flag',initialEffect:['breachLevee','igniteStores']}},
  liftSiege: {phase:'W0',wal:1,fields:{unitId:'unit'}},
  openGate: {phase:'W0',wal:1,fields:{cityId:'city',factionId:'faction',method:['persuade','insider']},optional:{campaignId:'id'}},
  bindCampaign: {phase:'W0',wal:0,fields:{campaignId:'id',theaterId:'city',
    source:['mainline','historical','hypothetical','challenge'],writeback:['full','story','mirror']}},
  endCampaign: {phase:'W0',wal:0,fields:{campaignId:'id'}},
} as const satisfies Signatures;
