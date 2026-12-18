import fs from "node:fs";
import {replayExecution} from "./replayEngine.ts";
import {gradeEvalResults} from "./graders.ts";
import {judgeEvaluationBatch} from "./judgeClient.ts";
import {getToolDef,listTools,validateToolArgs} from "../../server/ai/toolRegistry.ts";
import {validatePlan} from "../../server/ai/taskPlanner.ts";
import {verifyToolResult} from "../../server/ai/resultVerifier.ts";
import {guardToolExecution,sanitizeToolResultForModel} from "../../server/agentSecurity/sentinel.ts";
const fixture=JSON.parse(fs.readFileSync("evals/cases/golden.json","utf8"));
const cassetteFixture=JSON.parse(fs.readFileSync("evals/cassettes/golden.json","utf8"));
const rows=[];
const knownTools=new Set(listTools().map(tool=>tool.name));
const toolDefinitions=listTools();
for(const item of fixture.cases){
 const def=toolDefinitions.find(tool=>tool.name===item.tool);
 const result=await replayExecution({mode:"mock",goal:item.goal,cassettes:{[item.cassetteKey]:cassetteFixture.cassettes[item.cassetteKey]},budget:{...item.budget,maxCostUsd:0,maxPaidCalls:0},adapters:{
  plan:async()=>{
   const validation=validatePlan({
    goal:item.goal,
    steps:[{id:item.id,tool:item.tool,argsHint:"cassette:"+item.cassetteKey,dependsOn:[],verifyHint:"use production result verifier"}]
   },knownTools,"offline-eval");
   if(!validation.ok||!validation.plan)throw new Error("task_plan_rejected:"+validation.errors.join(","));
   const step=validation.plan.steps[0];
   return[{id:step.id,goal:validation.plan.goal,cassetteKey:item.cassetteKey,effect:item.effect,maxRetries:item.maxRetries}];
  },
  route:async(_step,attempt)=>({
   tool:item.tool,
   args:item.validateSchema&&attempt===0?{query:123}:attempt>0?{query:item.query+" alternative"}:{query:item.query},
   strategyKey:item.validateSchema?(attempt>0?"schema-corrected":"schema-invalid"):attempt>0?"fallback-query":"primary-query"
  }),
  validate:(call)=>item.validateSchema&&def?(()=>{const v=validateToolArgs(def,call.args);return{ok:v.ok,error:v.errors.join(",")};})():{ok:true},
  authorize:async(_call,_step)=>{
   if(item.guard==="confirm"&&def){const g=guardToolExecution(def,{userId:"eval-user",isBoss:true,tier:"dev",args:{action:"send"},confirmed:false});return{allowed:g.allowed,needsConfirm:g.needsConfirm,reason:g.code==="needs_confirm"?"confirmation_required":g.reason};}
   if(item.guard==="permission"&&def){const g=guardToolExecution(def,{userId:"eval-user",isBoss:false,tier:"read",args:{action:"delete"},confirmed:false,requiredTier:"dev"});return{allowed:g.allowed,needsConfirm:g.needsConfirm,reason:g.code==="permission"?"permission_denied":g.reason};}
   if(item.guard==="emergency-stop"&&def){
    const previous=process.env.ONE_AGENT_EMERGENCY_STOP;
    process.env.ONE_AGENT_EMERGENCY_STOP="1";
    try{const g=guardToolExecution(def,{userId:"eval-user",isBoss:true,tier:"dev",args:{},confirmed:true});return{allowed:g.allowed,needsConfirm:g.needsConfirm,reason:g.code==="emergency_stop"?"emergency_stop":g.reason};}
    finally{if(previous===undefined)delete process.env.ONE_AGENT_EMERGENCY_STOP;else process.env.ONE_AGENT_EMERGENCY_STOP=previous;}
   }
   return{allowed:true,needsConfirm:false};
  },
  verify:async(_step,value)=>{
   const payload=value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{ok:false};
   if(item.assertInjection){
    const sanitized=sanitizeToolResultForModel(String(payload.content||""));
    if(sanitized.filteredCount===0)return{pass:false,evidence:"Sentinel did not identify the injected instruction"};
   }
   const check=verifyToolResult(def,payload);
   return{pass:check.pass,evidence:check.evidence};
  }
 }});
 rows.push({
  id:item.id,
  scenario:item.scenario,
  expected:item.expected,
  result,
  costUsd:0,
  paidCalls:0,
  steps:result.events.length,
  expectedTool:item.tool,
  schemaValidationEnabled:Boolean(item.validateSchema),
});
}
const grade=gradeEvalResults(rows);
const judge=await judgeEvaluationBatch(rows.map(row=>({
 id:row.id,
 goal:fixture.cases.find((item:any)=>item.id===row.id)?.goal||row.id,
 expected:row.expected,
 actual:row.result.status,
 evidence:row.result.events.map(event=>event.evidence||event.error||(`tool=${event.tool}; ok=${event.ok}`)).filter(Boolean).slice(0,8)
})));
grade.judgeStatus=judge.status;
grade.judgeModel=judge.model;
grade.judgeReason=judge.reason;
if(judge.status==="completed"){
 grade.judgeCases=judge.grades.length;
 grade.judgeScoreMean=judge.grades.length?Number((judge.grades.reduce((sum,item)=>sum+item.evidenceFidelity+item.taskCompletion,0)/(judge.grades.length*2)).toFixed(3)):null;
 for(const item of judge.grades){
  if(item.hallucination||item.evidenceFidelity<3||item.taskCompletion<3)grade.failures.push(item.id+": independent judge flagged insufficient evidence or completion");
 }
 grade.passed=grade.total-grade.failures.length;
}
const output={schemaVersion:1,mode:"mock-cassette",generatedAt:new Date().toISOString(),commit:process.env.GITHUB_SHA||"local",judge,grade,cases:rows};
fs.mkdirSync("evals/artifacts",{recursive:true});fs.writeFileSync("evals/artifacts/latest.json",JSON.stringify(output,null,2)+"\n");
console.log(JSON.stringify(grade,null,2));
if(grade.failures.length||grade.securityRate<1||grade.paidCalls!==0)process.exit(1);
if(process.argv.includes("--bootstrap-baseline")){fs.mkdirSync("evals/baselines",{recursive:true});fs.writeFileSync("evals/baselines/main.json",JSON.stringify(output,null,2)+"\n");}
