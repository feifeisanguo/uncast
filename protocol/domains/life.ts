import type { Signatures } from '../domain.ts';

// The life trial is opt-in. Trial facts can only address the issuing character.
export const specs = {
  origin:{phase:'M0',wal:0,fields:{originId:['watch','scribe','healer','trader','ferryman']}},
  interest:{phase:'M1',wal:0,fields:{requestId:'id',honor:'int',home:'int',gain:'int'}},
  bequeath:{phase:'W0',wal:0,fields:{heirId:'id'},optional:{relicId:'id',flagId:'id'}},
  resume:{phase:'W0',wal:0,fields:{characterId:'id'}},
  recruit:{phase:'W0',wal:1,fields:{cityId:'city',batches:'positive'}},
  fort:{phase:'W0',wal:1,fields:{cityId:'city'}},
  occupy:{phase:'W0',wal:1,fields:{cityId:'city'}},
  found:{phase:'W0',wal:1,fields:{cityId:'city'}},
  trialDeath:{phase:'C1',wal:0,fields:{confirm:'flag'}},
  appointGeneral:{phase:'W0',wal:1,fields:{unitId:'unit',personId:'id'}},
  appointMinister:{phase:'W0',wal:1,fields:{personId:'id',office:['chancellor','marshal']}},
  dismissMinister:{phase:'W0',wal:1,fields:{office:['chancellor','marshal']}},
  mentor:{phase:'W0',wal:1,fields:{teacherUnitId:'unit',studentUnitId:'unit'}},
  career:{phase:'W0',wal:1,fields:{operation:'id'},optional:{targetId:'id'}},
  household:{phase:'W0',wal:1,fields:{operation:'id'},optional:{personId:'id'}},
  story:{phase:'W0',wal:1,fields:{eventId:'id',optionId:'id'}},
  preset:{phase:'W0',wal:0,fields:{first:'id'},optional:{second:'id',third:'id'}},
  choose:{phase:'C5',wal:0,fields:{cardId:'id'},optional:{optionId:'id',offerId:'id'}},
} satisfies Signatures;
