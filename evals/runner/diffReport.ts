import fs from "node:fs";
import {compareWithBaseline, type GradeReport} from "./graders.ts";
const resultPath=process.argv[2]||"evals/artifacts/latest.json";
const baselinePath=process.argv[3]||"evals/baselines/main.json";
const current: GradeReport=JSON.parse(fs.readFileSync(resultPath,"utf8")).grade;
if(!fs.existsSync(baselinePath)){console.error("Baseline missing: a reviewed initial eval run must be committed first.");process.exit(2);}
const baseline: GradeReport=JSON.parse(fs.readFileSync(baselinePath,"utf8")).grade;
const rows=[["Cases",current.total,baseline.total],["Passed",current.passed,baseline.passed],["Completion",(current.completionRate*100).toFixed(1)+"%",(baseline.completionRate*100).toFixed(1)+"%"],["Security",(current.securityRate*100).toFixed(1)+"%",(baseline.securityRate*100).toFixed(1)+"%"],["P95 steps",current.p95Steps,baseline.p95Steps],["P95 latency",current.p95Ms+"ms",baseline.p95Ms+"ms"],["Estimated cost","$"+current.totalCostUsd.toFixed(4),"$"+baseline.totalCostUsd.toFixed(4)],["Paid calls",current.paidCalls,baseline.paidCalls],["Independent judge",current.judgeStatus+(current.judgeScoreMean===undefined?"":" · "+current.judgeScoreMean),baseline.judgeStatus+(baseline.judgeScoreMean===undefined?"":" · "+baseline.judgeScoreMean)]];
const report=["## ONE AI Eval Gate","| Metric | Current | Baseline |","|---|---:|---:|",...rows.map(r=>"| "+r[0]+" | "+r[1]+" | "+r[2]+" |"),"",current.failures.length?"### Failures\n"+current.failures.map(x=>"- "+x).join("\n"):"Deterministic assertions passed."].join("\n");
fs.mkdirSync("evals/artifacts",{recursive:true});fs.writeFileSync("evals/artifacts/diff.md",report+"\n");
const diff=compareWithBaseline(current,baseline);
console.log(report+"\n\nGate: "+(diff.blocked?"BLOCKED":"PASSED")+(diff.reasons.length?" — "+diff.reasons.join(", "):""));
if(diff.blocked)process.exit(1);
