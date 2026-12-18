import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"one-voice-unified-task-"));
process.env.EARTH_ONE_AI_DB_FILE=path.join(root,"one_ai.db");
process.env.ONE_AI_ALLOW_PAID="0";

const [{executeVoiceServerTool},{closeRuntimeDb},{listUnifiedTasksForUser}]=await Promise.all([
 import("./toolExecutor.ts"),
 import("../agentRuntime/runtimeDb.ts"),
 import("../agentRuntime/unifiedTaskStore.ts")
]);

test("standalone authenticated voice tool calls create one unified task and deduplicate retries",async()=>{
 const ctx={uid:"voice_user_001",authUserId:"voice_user_001",lang:"en",sessionId:"voice_session_001"};
 const first=await executeVoiceServerTool("tool_catalog",{category:"system"},ctx);
 assert.equal(first?.ok,true);
 assert.equal(typeof first?.unifiedTaskId,"string");

 const rows=listUnifiedTasksForUser("voice_user_001");
 assert.equal(rows.length,1);
 assert.equal(rows[0].channel,"voice");
 assert.equal(rows[0].status,"completed");
 assert.equal((rows[0].result as any)?.tool,"tool_catalog");
 assert.equal((rows[0].result as any)?.ok,true);
 assert.match(String((rows[0].result as any)?.summary||""),/注册工具/);

 const retry=await executeVoiceServerTool("tool_catalog",{category:"system"},ctx);
 assert.equal(retry?.ok,false);
 assert.equal(retry?.deduplicated,true);
 assert.equal(retry?.unifiedTaskId,first?.unifiedTaskId);
 assert.equal(listUnifiedTasksForUser("voice_user_001").length,1);
});

test("AgentExecutor and MCP can opt out of nested voice task envelopes",async()=>{
 const before=listUnifiedTasksForUser("voice_user_001").length;
 const agent=await executeVoiceServerTool("tool_catalog",{category:"browser"},{
  uid:"voice_user_001",authUserId:"voice_user_001",lang:"en",sessionId:"agent_session",
  taskId:"agt_parent_task_001"
 });
 assert.equal(agent?.ok,true);

 const mcp=await executeVoiceServerTool("tool_catalog",{category:"browser"},{
  uid:"voice_user_001",authUserId:"voice_user_001",lang:"en",sessionId:"mcp_session",
  unifiedTaskTracking:false
 });
 assert.equal(mcp?.ok,true);
 assert.equal(listUnifiedTasksForUser("voice_user_001").length,before);
 closeRuntimeDb();
});
