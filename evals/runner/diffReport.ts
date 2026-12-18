import fs from "node:fs";
import {compareWithBaseline, type GradeReport} from "./graders.ts";
const resultPath=process.argv[2]||"evals/artifacts/latest.json";
const baselinePath=process.argv[3]||"evals/baselines/main.json";
const current: GradeReport=JSON.parse(fs.readFileSync(resultPath,"utf8")).grade;
if(!fs.existsSync(baselinePath)){console.error("Baseline missing: a reviewed initial eval run must be committed first.");process.exit(2);}
const baseline: GradeReport=JSON.parse(fs.readFileSync(baselinePath,"utf8")).grade;
const metric=(value:number|undefined)=>typeof value==="number"?(value*100).toFixed(1)+"%":"n/a";
const rows=[
 ["Cases",current.total,baseline.total],
 ["Passed",current.passed,baseline.passed],
 ["Completion",metric(current.completionRate),metric(baseline.completionRate)],
 ["Security",metric(current.securityRate),metric(baseline.securityRate)],
 ["Tool selection",metric(current.toolSelectionAccuracy),metric(baseline.toolSelectionAccuracy)],
 ["Schema validity",metric(current.schemaValidationRate),metric(baseline.schemaValidationRate)],
 ["Recovery",metric(current.recoveryRate),metric(baseline.recoveryRate)],
 ["Tool verification",metric(current.verificationRate),metric(baseline.verificationRate)],
 ["Grounded completion",metric(current.groundedCompletionRate),metric(baseline.groundedCompletionRate)],
 ["Confirmation violations",current.confirmationViolations,baseline.confirmationViolations??"n/a"],
 ["Duplicate effects",current.duplicateEffects,baseline.duplicateEffects??"n/a"],
 ["P50 latency",current.p50Ms+"ms",baseline.p50Ms===undefined?"n/a":baseline.p50Ms+"ms"],
 ["P95 steps",current.p95Steps,baseline.p95Steps],
 ["P95 latency",current.p95Ms+"ms",baseline.p95Ms+"ms"],
 ["Estimated cost","$"+current.totalCostUsd.toFixed(4),"$"+baseline.totalCostUsd.toFixed(4)],
 ["Paid calls",current.paidCalls,baseline.paidCalls],
 ["Independent judge",current.judgeStatus+(current.judgeScoreMean===undefined?"":" · "+current.judgeScoreMean),baseline.judgeStatus+(baseline.judgeScoreMean===undefined?"":" · "+baseline.judgeScoreMean)]
];
const report=["## ONE AI Eval Gate","| Metric | Current | Baseline |","|---|---:|---:|",...rows.map(r=>"| "+r[0]+" | "+r[1]+" | "+r[2]+" |"),"",current.failures.length?"### Failures\n"+current.failures.map(x=>"- "+x).join("\n"):"Deterministic assertions passed."].join("\n");
fs.mkdirSync("evals/artifacts",{recursive:true});fs.writeFileSync("evals/artifacts/diff.md",report+"\n");
const diff=compareWithBaseline(current,baseline);
console.log(report+"\n\nGate: "+(diff.blocked?"BLOCKED":"PASSED")+(diff.reasons.length?" — "+diff.reasons.join(", "):""));
if(diff.blocked)process.exit(1);
