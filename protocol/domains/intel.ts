import type { Signatures } from '../domain.ts';

// Explicit scenario inputs for properties not carried by Seat. A seat can register
// only its own profile; contacts never supply another person's true attributes.
export const specs = {
  profile:{phase:'M4',wal:0,fields:{fame:'score',loyalty:'score',reputation:'score',intellect:'score',discernment:'flag'},
    optional:{leadership:'score',strength:'score',politics:'score',charm:'score',previousLoyalty:'score'}},
  preference:{phase:'M4',wal:0,fields:{envoyId:'seat',relation:'score',wishMet:'flag',hostile:'flag'}},
  visit:{phase:'W0',wal:1,fields:{personId:'seat'}},
  recommend:{phase:'W0',wal:1,fields:{personId:'seat'}},
  recruit:{phase:'W0',wal:1,fields:{personId:'seat'}},
  rumor:{phase:'W0',wal:0,fields:{observerId:'seat',subjectId:'seat',cityId:'city',bias:'int'},optional:{sign:'flag'}},
  report:{phase:'W0',wal:0,fields:{cityId:'city',pageId:'id',voucherId:'id',reported:'int',difficulty:'score'}},
  inquire:{phase:'W0',wal:1,fields:{cityId:'city',caseId:'id',method:['open','covert','cross']},optional:{letters:'positive'}},
  transfer:{phase:'W0',wal:0,fields:{caseId:'id',recipientId:'seat'}},
  publish:{phase:'C4',wal:0,fields:{caseId:'id'}},
  bureau:{phase:'M4',wal:0,fields:{cityId:'city',level:'int',nodeId:'id',decoyLimit:'positive'},optional:{secondNodeId:'id'}},
  applyDecoy:{phase:'M4',wal:0,fields:{cityId:'city',nodeId:'id'},optional:{secondNodeId:'id'}},
  plantDecoy:{phase:'W0',wal:1,fields:{applicationId:'id'}},
  spy:{phase:'W0',wal:1,fields:{cityId:'city',targetCityId:'city',nodeId:'id',acquisition:'score',exposure:'score',delayMonths:'positive',voucherId:'id'},optional:{secondNodeId:'id'}},
} satisfies Signatures;
