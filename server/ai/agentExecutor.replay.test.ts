import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir=fs.mkdtempSync(path.join(os.tmpdir(),"one-agent-replay-"));
process.env.EARTH_ONE_AI_DB_FILE=path.join(tempDir,"one_ai.db");
process.env.EARTH_ONE_AI_MEMORY_DB_FILE=path.join(tempDir,"ai_memory.db");
process.env.ONE_AI_TRACE_INCREMENTAL="1";
process.env.ONE_AI_TRACE_CAPTURE_FINAL_REPLY="0";
process.env.ONE_AI_ALLOW_PAID="0";
process.env.ONE_AGENT_BROWSER="0";
process.env.ONE_AI_PLANNER="1";
process.env.ONE_AI_VERIFIER="0";
process.env.ONE_AI_ERROR_RECOVERY="0";
process.env.ONE_AI_PLAYBOOKS="0";

const [{runAgentTask},{getExecutionTrace},{validatePlan},{getUnifiedTaskForUser}]=await Promise.all([
 import("./agentExecutor.ts"),
 import("./executionTrace.ts"),
 import("./taskPlanner.ts"),
 import("../agentRuntime/unifiedTaskStore.ts")
]);

test("real AgentExecutor runs against injected deterministic decision and server handler",async()=>{
 let decisionCount=0,toolCalls=0;
 const result=await runAgentTask({
  userId:"eval_user_001",
  subjectKey:"eval_user_001",
  userTier:"free",
  urlProfileKey:"eval_profile_001",
  lang:"en",
  sessionId:"eval_session_001",
  prompt:"Search the local fixture memory",
  systemPrompt:"You are a deterministic offline test agent.",
  history:[],
  mode:"general",
  maxSteps:3,
  deadlineMs:8000,
  extraServerHandlers:{
   memory_search:async(args)=>{
    toolCalls++;
    assert.equal(args.query,"fixture memory");
    return{ok:true,summary:"Fixture memory record found",results:[{id:"memory_fixture",summary:"Fixture memory record found",source:"cassette"}]};
   }
  },
  decideNextStepOverride:async()=>{
   decisionCount++;
   if(decisionCount===1){
    return{success:true,text:"",toolCalls:[{id:"call_memory_1",name:"memory_search",args:{query:"fixture memory"}}],invalidCalls:[],endpointId:null,totalTokens:0};
   }
   return{success:true,text:"The fixture memory task is complete.",toolCalls:[],invalidCalls:[],endpointId:null,totalTokens:0};
  }
 });
 assert.equal(decisionCount,2);
 assert.equal(toolCalls,1);
 assert.equal(result.success,true);
 assert.equal(result.stoppedReason,"completed");
 assert.equal(result.steps.length,1);
 assert.equal(result.steps[0].ok,true);
 assert.ok(result.traceId);
 const trace=getExecutionTrace(result.traceId!);
 assert.ok(trace);
 assert.equal(trace!.toolEvents.length,1);
 assert.equal(trace!.toolEvents[0].verified,true);
 assert.ok(trace!.toolEvents[0].resultPreview);
 assert.equal(trace!.usage?.paidCalls,0);
 assert.equal(trace!.usage?.estimatedCostUsd,0);
 assert.ok(!JSON.stringify(trace).includes("fixture_session_secret"));
});


test("production AgentExecutor executes a validated multi-step TaskPlanner plan offline",async()=>{
 const validated=validatePlan({
  goal:"Retrieve two independent fixture memory records",
  steps:[
   {id:"s1",tool:"memory_search",argsHint:"query=fixture memory alpha",dependsOn:[],verifyHint:"first record is returned"},
   {id:"s2",tool:"memory_search",argsHint:"query=fixture memory beta",dependsOn:["s1"],verifyHint:"second record is returned"}
  ]
 },new Set(["memory_search"]),"offline-e2e");
 assert.equal(validated.ok,true);
 assert.ok(validated.plan);

 let planCalls=0,decisionCount=0;
 const seenQueries:string[]=[];
 const result=await runAgentTask({
  userId:"eval_user_002",
  subjectKey:"eval_user_002",
  userTier:"free",
  urlProfileKey:"eval_profile_002",
  lang:"en",
  sessionId:"eval_session_002",
  prompt:"请一步步完成调研：分别检索两条本地测试记忆，然后汇总。",
  systemPrompt:"You are a deterministic offline test agent. Only report returned fixture evidence.",
  history:[],
  mode:"research",
  allowedTools:["memory_search"],
  maxSteps:3,
  deadlineMs:8000,
  generateTaskPlanOverride:async(params)=>{
   planCalls++;
   assert.ok(params.toolNames.includes("memory_search"));
   return validated.plan!;
  },
  extraServerHandlers:{
   memory_search:async(args)=>{
    const query=String(args.query||"");
    seenQueries.push(query);
    return{
     ok:true,
     summary:"Fixture record returned for "+query,
     results:[{id:query.replace(/\s+/g,"_"),summary:"Fixture record returned for "+query,source:"offline-e2e"}]
    };
   }
  },
  decideNextStepOverride:async()=>{
   decisionCount++;
   if(decisionCount===1)return{success:true,text:"",toolCalls:[{id:"e2e_search_alpha",name:"memory_search",args:{query:"fixture memory alpha"}}],invalidCalls:[],endpointId:null,totalTokens:0};
   if(decisionCount===2)return{success:true,text:"",toolCalls:[{id:"e2e_search_beta",name:"memory_search",args:{query:"fixture memory beta"}}],invalidCalls:[],endpointId:null,totalTokens:0};
   return{success:true,text:"Both fixture records were returned and checked.",toolCalls:[],invalidCalls:[],endpointId:null,totalTokens:0};
  }
 });

 assert.equal(planCalls,1);
 assert.equal(decisionCount,3);
 assert.deepEqual(seenQueries,["fixture memory alpha","fixture memory beta"]);
 assert.equal(result.success,true);
 assert.equal(result.stoppedReason,"completed");
 assert.equal(result.steps.length,2);
 assert.ok(result.steps.every(step=>step.ok));
 assert.equal(result.plan?.steps.length,2);
 assert.ok(result.traceId);
 const trace=getExecutionTrace(result.traceId!);
 assert.ok(trace);
 assert.equal(trace!.planStepCount,2);
 assert.equal(trace!.toolEvents.length,2);
 assert.ok(trace!.toolEvents.every(event=>event.verified===true));
 assert.equal(trace!.usage?.paidCalls,0);
 assert.equal(trace!.usage?.estimatedCostUsd,0);
 assert.ok((trace!.events||[]).some(event=>event.type==="plan_created"));
 assert.ok(result.unifiedTaskId);
 const unified=getUnifiedTaskForUser("eval_user_002",result.unifiedTaskId!);
 assert.ok(unified);
 assert.equal(unified!.channel,"chat");
 assert.equal(unified!.status,"completed");
 assert.equal(unified!.stepsExecuted,2);
 assert.equal(getUnifiedTaskForUser("different_user",result.unifiedTaskId!),null);
});
