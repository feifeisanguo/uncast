// Transaction-local JSON, not an Intent, journal entry or plugin write capability.
// WAL is quoted for provenance only: the host reserves and charges the whole batch.
type Origin={
  worldId:string;weekIndex:number;seatId:string;factionId:string;intentId:string;
  sequence:number;batchId:string|null;
};
type Inquiry=Origin & {
  domain:'intel';action:'inquire';ledger:'information';receiptKind:'inquiryAccepted';
  inquiryId:string;caseId:string;cityId:string;
};
export type LinkedEffect=
  | {kind:'spendCityWorkOrder';businessKey:string;phase:'W0';source:Inquiry & {method:'open'};
      owner:{ledger:'authority';account:'letters';cityId:string};cost:{wal:number;cityWorkOrder:number}}
  | {kind:'spendFactionQuota';businessKey:string;phase:'W0';source:Inquiry & {method:'covert'};
      owner:{ledger:'authority';account:'politics';factionId:string};cost:{wal:number;factionQuota:1}}
  | {kind:'relocateVeterans';businessKey:string;phase:'C2';source:Origin & {
      domain:'economy';action:'migrate';ledger:'material';receiptKind:'personsMoved';flowId:string};
      owner:{ledger:'material';account:'registry';fromCityId:string;toCityId:string};
      // Residents have already moved. Only their service records can follow.
      cost:{wal:number;persons:number};remainingPersons:number};
