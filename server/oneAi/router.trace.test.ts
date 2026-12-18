import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tempDir=fs.mkdtempSync(path.join(os.tmpdir(),"one-router-trace-"));
process.env.EARTH_ONE_AI_DB_FILE=path.join(tempDir,"router.db");
process.env.ONE_AI_ALLOW_PAID="0";
const {OneAiRouterEngine}=await import("./router.ts");

test("real router emits a route failure trace without contacting a model",async()=>{
 const events:Array<Record<string,unknown>>=[];
 const router=new OneAiRouterEngine();
 const result=await router.executeUnifiedTurn({
  requestId:"eval_route_no_endpoint",
  subjectKey:"eval_router_user",
  userTier:"free",
  prompt:"offline route trace probe",
  messages:[{role:"user",content:"offline route trace probe"}],
  stream:false,
  forceEndpointIdForAdminTest:"endpoint_does_not_exist",
  onRouteEvent:event=>events.push(event as unknown as Record<string,unknown>)
 });
 assert.equal(result.success,false);
 assert.equal(result.totalTokens,0);
 assert.equal(result.estimatedCostUsd,0);
 assert.equal(events.length,1);
 assert.equal(events[0].status,"failed");
 assert.equal(events[0].paidCall,false);
});
