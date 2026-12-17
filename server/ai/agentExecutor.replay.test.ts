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

const [{runAgentTask},{getExecutionTrace}]=await Promise.all([
 import("./agentExecutor.ts"),
 import("./executionTrace.ts")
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
