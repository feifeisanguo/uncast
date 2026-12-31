// Only living, posted commanders in this seat's view. The teacher's identity
// can disappear without removing a student's completed training.
export interface MentorshipView {
  commanders:{
    unitId:string;cityId:string;personId:string;name:string;
    base:number;teachableSkill:string;tactic:string;
    leadership:number;skill:string|null;technique:string|null;
    teacherUnitId:string|null;completedWeek:number|null;interruptedWeek:number|null;
  }[];
  courses:{teacherUnitId:string;studentUnitId:string;startWeek:number}[];
  moves:{unitId:string;toCityId:string;partnerUnitId:string}[];
}
