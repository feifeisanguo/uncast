import type {Signatures} from '../domain.ts';

// One signed edge per clause. The two drafts differ only in counterpartyId;
// obligorId is absolute (for passage it is the grantor). Weeks are inclusive.
const clause = {treatyId:'id',revision:'positive',clauseId:'id'} as const;
const release = {incidentId:'id'} as const;
export const specs = {
  draftTreaty:{phase:'M1',wal:0,fields:{...clause,counterpartyId:'faction',obligorId:'faction',
    actionType:['truce','peace','nonAggression','alliance','passage','trade','aid','jointAttack','grain','gold','cession','tribute','protection'],
    startWeekIndex:'int',endWeekIndex:'int',exit:['expiry','notice'],penalty:'score',disclosure:['public','secret'],proofRef:'id'},
    optional:{targetCityId:'city',theaterId:'id',enemyId:'faction',roadId:'id',tariffPermille:'int',etaWeekIndex:'int',required:'positive',
      minimumPermille:'positive',graceWeeks:'positive',experimentalFlex:'flag',excuse:['none','closure']}},
  signTreaty:{phase:'M4',wal:0,fields:{...clause,counterpartyId:'faction'}},
  revokeAccess:{phase:'W0',wal:1,fields:{...clause,effectiveWeekIndex:'int'}},
  deliver:{phase:'W0',wal:1,fields:{...clause,fromCityId:'city',amount:'positive'}},
  withdrawAid:{phase:'W0',wal:1,fields:clause},
  classifyCause:{phase:'M1',wal:0,fields:{targetId:'faction',incidentId:'id'}},
  declareWar:{phase:'M4',wal:0,fields:{targetId:'faction',cause:['confirmed','suspected','fabricated']},optional:{incidentId:'id'}},
  transferProof:{phase:'W0',wal:1,fields:{...release,recipientId:'seat'},optional:{copy:['clue','verified']}},
  publishProof:{phase:'W5',wal:0,fields:release},
  reviewProof:{phase:'C4',wal:0,fields:release},
  sanction:{phase:'M4',wal:0,fields:{campaignId:'id',noticeId:'id',targetId:'faction',
    responseType:['embargo','sever','expedition','cession','compensation']}},
  respondSanction:{phase:'M4',wal:0,fields:{campaignId:'id',decision:['accept','refuse'],baseWillingness:'score'}},
} as const satisfies Signatures;
