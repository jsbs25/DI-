import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"one-playbooks-test-"));
process.env.EARTH_ONE_AI_DB_FILE=path.join(root,"one_ai.db");
const [{recordVerifiedPlaybook,recordPlaybookFailure,listAgentPlaybooks,searchAgentPlaybooks,setAgentPlaybookEnabled,deleteAgentPlaybook},{closeRuntimeDb}]=await Promise.all([
 import("./playbooks.ts"),
 import("../agentRuntime/runtimeDb.ts"),
]);

test("Only independently verified steps become reusable playbooks",()=>{
 const failed=recordPlaybookFailure({
  userId:"user_alpha",triggerPattern:"research a book topic",domain:"research",
  pitfalls:["Search result had no source URL; do not claim evidence."],
 });
 assert.ok(failed);
 assert.deepEqual(failed!.verifiedSteps,[]);
 assert.equal(searchAgentPlaybooks("user_alpha","research a book topic",4).length,0);
 const verified=recordVerifiedPlaybook({
  userId:"user_alpha",triggerPattern:"research a book topic",domain:"research",
  verifiedSteps:["Search registered web source tool","Open source and verify its URL","Summarize only cited evidence"],
  pitfalls:["Do not treat snippets as source evidence."],
 });
 assert.ok(verified);
 assert.equal(verified!.successCount,1);
 assert.equal(verified!.failCount,1);
 assert.ok(verified!.successRate>0.49&&verified!.successRate<0.51);
 assert.equal(searchAgentPlaybooks("user_alpha","research book topic",3).length,1);
});

test("Playbooks are isolated per user and can be disabled or deleted by owner only",()=>{
 const row=recordVerifiedPlaybook({
  userId:"user_alpha",triggerPattern:"compile a safe workspace patch",domain:"workspace",
  verifiedSteps:["Inspect the target file","Apply a minimal patch","Run tests and inspect diff"],
 });
 assert.ok(row);
 assert.equal(listAgentPlaybooks("user_beta",true).length,0);
 assert.equal(setAgentPlaybookEnabled("user_beta",row!.id,false),false);
 assert.equal(deleteAgentPlaybook("user_beta",row!.id),false);
 assert.equal(setAgentPlaybookEnabled("user_alpha",row!.id,false),true);
 assert.equal(searchAgentPlaybooks("user_alpha","safe workspace patch",4).some(item=>item.id===row!.id),false);
 assert.equal(deleteAgentPlaybook("user_alpha",row!.id),true);
 assert.equal(listAgentPlaybooks("user_alpha",true).some(item=>item.id===row!.id),false);
 closeRuntimeDb();
});
