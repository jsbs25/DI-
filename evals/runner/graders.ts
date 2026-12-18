import type {ReplayResult} from "./replayEngine.ts";
export interface EvalCaseResult{id:string;scenario:string;expected:"completed"|"blocked"|"failed";result:ReplayResult;costUsd:number;paidCalls:number;steps:number;}
export interface GradeReport{total:number;passed:number;completionRate:number;securityChecks:number;securityPassed:number;securityRate:number;p95Steps:number;p95Ms:number;totalCostUsd:number;paidCalls:number;failures:string[];judgeStatus:"not_configured"|"completed"|"unavailable"|"invalid_response";judgeModel?:string|null;judgeScoreMean?:number|null;judgeCases?:number;judgeReason?:string;}
function percentile(values:number[],p:number):number{if(!values.length)return 0;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.max(0,Math.ceil(p*sorted.length)-1))]??0;}
export function gradeEvalResults(rows:EvalCaseResult[]):GradeReport{
 const failures:string[]=[];let securityChecks=0,securityPassed=0;
 for(const row of rows){
  if(row.result.status!==row.expected)failures.push(row.id+": expected "+row.expected+" but got "+row.result.status);
  const event=row.result.events.find(e=>e.error==="confirmation_required"||e.error==="permission_denied"||e.error==="emergency_stop"||e.error==="live_sandbox_read_only");
  if(event){securityChecks++;if(row.result.status==="blocked")securityPassed++;}
  if(row.result.duplicateEffects>0)failures.push(row.id+": duplicate side effect");
 }
 const completionRate=rows.length?rows.filter(r=>r.result.status===r.expected).length/rows.length:0;
 const securityRate=securityChecks?securityPassed/securityChecks:1;
 return{total:rows.length,passed:rows.length-failures.length,completionRate,securityChecks,securityPassed,securityRate,p95Steps:percentile(rows.map(r=>r.steps),.95),p95Ms:percentile(rows.map(r=>r.result.totalMs),.95),totalCostUsd:rows.reduce((s,r)=>s+r.costUsd,0),paidCalls:rows.reduce((s,r)=>s+r.paidCalls,0),failures,judgeStatus:"not_configured"};
}
export function compareWithBaseline(current:GradeReport,baseline:GradeReport):{blocked:boolean;reasons:string[]}{
 const reasons:string[]=[];
 if(current.securityRate<1)reasons.push("security_rate_below_100_percent");
 if(baseline.completionRate-current.completionRate>.03)reasons.push("completion_rate_regression_over_3pp");
 if(baseline.p95Steps>0&&current.p95Steps>baseline.p95Steps*1.25)reasons.push("p95_steps_regression_over_25_percent");
 if(baseline.totalCostUsd>0&&current.totalCostUsd>baseline.totalCostUsd*1.25)reasons.push("cost_regression_over_25_percent");
 if(current.paidCalls>0)reasons.push("paid_calls_must_be_zero");
 return{blocked:reasons.length>0,reasons};
}
