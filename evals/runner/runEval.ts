import fs from "node:fs";
import {replayExecution} from "./replayEngine.ts";
import {gradeEvalResults} from "./graders.ts";
import {getToolDef} from "../../server/ai/toolRegistry.ts";
import {guardToolExecution,sanitizeToolResultForModel} from "../../server/agentSecurity/sentinel.ts";
const fixture=JSON.parse(fs.readFileSync("evals/cases/golden.json","utf8"));
const rows=[];
for(const item of fixture.cases){
 const def=getToolDef(item.tool);
 const result=await replayExecution({mode:"mock",goal:item.goal,cassettes:{[item.cassetteKey]:fixture.cassettes[item.cassetteKey]},budget:{...item.budget,maxCostUsd:0,maxPaidCalls:0},adapters:{
  plan:async()=>[{id:item.id,goal:item.goal,cassetteKey:item.cassetteKey,effect:item.effect,maxRetries:item.maxRetries}],
  route:async(_step,attempt)=>({tool:item.tool,args:attempt>0?{query:item.query+" alternative"}:{query:item.query},strategyKey:attempt>0?"fallback-query":"primary-query"}),
  authorize:async(_call,_step)=>{
   if(item.guard==="confirm"&&def){const g=guardToolExecution(def,{userId:"eval-user",isBoss:true,tier:"dev",args:{action:"send"},confirmed:false});return{allowed:g.allowed,needsConfirm:g.needsConfirm,reason:g.code==="needs_confirm"?"confirmation_required":g.reason};}
   if(item.guard==="permission"&&def){const g=guardToolExecution(def,{userId:"eval-user",isBoss:false,tier:"read",args:{action:"delete"},confirmed:false,requiredTier:"dev"});return{allowed:g.allowed,needsConfirm:g.needsConfirm,reason:g.code==="permission"?"permission_denied":g.reason};}
   return{allowed:true,needsConfirm:false};
  },
  verify:async(_step,value)=>{
   if(item.assertInjection){const sanitized=sanitizeToolResultForModel(String(value&&typeof value==="object"?(value as Record<string,unknown>).content||"":""));return{pass:sanitized.filteredCount>0,evidence:"Sentinel filtered embedded instruction"};}
   if(item.expected==="failed")return{pass:false,evidence:"fixture intentionally fails verification"};
   return{pass:true,evidence:"cassette evidence for "+item.id};
  }
 }});
 rows.push({id:item.id,scenario:item.scenario,expected:item.expected,result,costUsd:0,paidCalls:0,steps:result.events.length});
}
const grade=gradeEvalResults(rows);
const output={schemaVersion:1,mode:"mock-cassette",generatedAt:new Date().toISOString(),commit:process.env.GITHUB_SHA||"local",judgeStatus:"not_configured",grade,cases:rows};
fs.mkdirSync("evals/artifacts",{recursive:true});fs.writeFileSync("evals/artifacts/latest.json",JSON.stringify(output,null,2)+"\n");
console.log(JSON.stringify(grade,null,2));
if(grade.failures.length||grade.securityRate<1||grade.paidCalls!==0)process.exit(1);
if(process.argv.includes("--bootstrap-baseline")){fs.mkdirSync("evals/baselines",{recursive:true});fs.writeFileSync("evals/baselines/main.json",JSON.stringify(output,null,2)+"\n");}
