import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir=fs.mkdtempSync(path.join(os.tmpdir(),"one-ai-trace-test-"));
process.env.EARTH_ONE_AI_DB_FILE=path.join(tempDir,"trace.db");
process.env.ONE_AI_TRACE_INCREMENTAL="1";
process.env.ONE_AI_TRACE_CAPTURE_FINAL_REPLY="0";
const {ExecutionTraceRecorder,getExecutionTrace,buildEvaluationCaseFromTrace}=await import("./executionTrace.ts");

test("versioned execution trace incrementally persists redacted route, tool and verification events",()=>{
 const trace=new ExecutionTraceRecorder({traceId:"trc_test_phase1",taskId:"task_test_1",userId:"user_alpha",sessionId:"session_private",prompt:"Research contact alice@example.com using public sources",mode:"research"});
 trace.setModel("endpoint_demo","provider_demo");
 trace.recordRouteDecision({endpointId:"endpoint_demo",canonicalId:"model_demo",providerId:"provider_demo",attempt:1,status:"succeeded",latencyMs:120,ttftMs:44,totalTokens:50,estimatedCostUsd:0,paidCall:false});
 const event=trace.startToolEvent({step:1,toolName:"web_research",category:"research",args:{query:"public source",apiKey:"sk-123456789012345678901234",email:"alice@example.com"}});
 trace.finishToolEvent(event,{ok:true,durationMs:10,verified:true,verificationEvidence:"two sources matched",resultSummary:"Found two public sources",resultPreview:{ok:true,content:"public evidence",cookie:"session=secret",contact:"alice@example.com",fullName:"Alice Example",screenshotBase64:"c2NyZWVuc2hvdCBjb250ZW50",domSnapshot:"<html>private page</html>"}});
 trace.setMemorySnapshot({hasPrivateMemoryContext:true,source:"conversation-context"});
 trace.setUsage({totalTokens:50,paidCalls:0,estimatedCostUsd:0});
 trace.setFinalReply("This is a private final answer.");
 const saved=trace.finalize({status:"completed",stoppedReason:"completed",verified:true,totalTokens:50});
 const stored=getExecutionTrace(saved.traceId);
 assert.ok(stored);
 assert.equal(stored.schemaVersion,2);
 assert.equal(stored.finalReply,null);
 assert.equal(stored.finalReplySha256?.length,64);
 assert.ok((stored.finalReplyBytes||0)>0);
 assert.equal(stored.routeEvents?.length,1);
 assert.equal(stored.toolEvents[0].verified,true);
 assert.equal(stored.toolEvents[0].resultPreview && (stored.toolEvents[0].resultPreview as Record<string,unknown>).cookie,"[REDACTED]");
 assert.ok(!JSON.stringify(stored).includes("alice@example.com"));
 assert.ok(!JSON.stringify(stored).includes("sk-123456789012345678901234"));
});
test("trace export is anonymized and omits ownership identifiers",()=>{
 const stored=getExecutionTrace("trc_test_phase1");assert.ok(stored);
 const item=buildEvaluationCaseFromTrace(stored!);
 const text=JSON.stringify(item);
 assert.equal("userId" in item,false);
 assert.equal("sessionId" in item,false);
 assert.equal("taskId" in item,false);
 assert.ok(!text.includes("user_alpha"));
 assert.ok(!text.includes("session_private"));
});
