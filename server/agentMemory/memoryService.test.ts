import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root=fs.mkdtempSync(path.join(os.tmpdir(),"one-memory-service-test-"));
process.env.EARTH_ONE_AI_DB_FILE=path.join(root,"one_ai.db");
process.env.EARTH_ONE_AI_MEMORY_DB_FILE=path.join(root,"ai_memory.db");
process.env.ONE_MEMORY_DISABLE_LOCAL_EMBED="1";
process.env.ONE_AI_MEMORY_SERVICE_V2="1";

const [{memoryService},{aiMemoryStore},{closeRuntimeDb,getRuntimeDb},{queryPersistentFacts,listPersistentFacts}]=await Promise.all([
 import("./memoryService.ts"),
 import("../ai/memoryStore.ts"),
 import("../agentRuntime/runtimeDb.ts"),
 import("./persistentMemory.ts")
]);

test("MemoryService migrates legacy facts idempotently and supersedes the old FTS/Mem0 source",async()=>{
 const saved=aiMemoryStore.upsertMemory({
  userId:"user_alpha",category:"preference",canonicalKey:"pref:colour",summary:"Prefers basalt blue notebooks for private study",
  keywords:"basalt blue notebook study",confidence:0.98,importance:8,sourceQuote:"I prefer basalt blue notebooks"
 });
 assert.ok(saved.memory);
 const legacyId=saved.memory!.id;
 const first=await memoryService.migrateLegacyMemories("user_alpha");
 assert.equal(first.scanned,1);
 assert.equal(first.migrated,1);
 assert.equal(first.supersededLegacy,1);
 const second=await memoryService.migrateLegacyMemories("user_alpha");
 assert.equal(second.migrated,0);
 assert.equal(second.alreadyMapped,0); // superseded legacy rows are intentionally absent from the next active scan
 assert.equal(second.supersededLegacy,0);
 assert.equal(aiMemoryStore.listMemories("user_alpha",{status:"active",limit:30}).some(item=>item.id===legacyId),false);
 assert.equal(aiMemoryStore.listMemories("user_alpha",{status:"superseded",limit:30}).some(item=>item.id===legacyId),true);
 const canonical=await memoryService.list("user_alpha");
 assert.equal(canonical.length,1);
 assert.equal(canonical[0].content,"Prefers basalt blue notebooks for private study");

 // A feature-flag rollback must restore only facts whose canonical successor
 // remains active; the legacy index must not stay silently empty.
 process.env.ONE_AI_MEMORY_SERVICE_V2="0";
 const rollback=await memoryService.list("user_alpha");
 assert.equal(rollback.length,1);
 assert.equal(rollback[0].legacy,true);
 assert.equal(aiMemoryStore.listMemories("user_alpha",{status:"active",limit:30}).some(item=>item.id===legacyId),true);
 process.env.ONE_AI_MEMORY_SERVICE_V2="1";
});

test("MemoryService correction and tombstone deletion remove old facts from recall",async()=>{
 const old=await memoryService.search("user_alpha","basalt blue notebook",5);
 assert.equal(old.memories.length,1);
 const correction=await memoryService.correct("user_alpha",old.memories[0].id,"Prefers amber white notebooks for private study");
 assert.equal(correction.ok,true);
 assert.equal(correction.action,"superseded");
 const oldRecall=await queryPersistentFacts({userId:"user_alpha",query:"basalt blue notebook",skipVector:true});
 assert.equal(oldRecall.some((hit) => hit.fact.content.includes("basalt blue")),false); // a lexical match may return the corrected fact on shared words, never the superseded text
 const current=await memoryService.search("user_alpha","amber white notebook",5);
 assert.equal(current.memories.length,1);
 assert.match(current.memories[0].content,/amber white/);
 const deleted=await memoryService.delete("user_alpha",current.memories[0].id);
 assert.equal(deleted.ok,true);
 assert.equal(deleted.action,"deleted");
 assert.equal(listPersistentFacts("user_alpha").length,0);
 const afterDelete=await memoryService.search("user_alpha","amber white notebook",5);
 assert.equal(afterDelete.memories.length,0);
});

test("MemoryService rollback restores corrected text and never resurrects deleted facts",async()=>{
 const legacy=aiMemoryStore.upsertMemory({
  userId:"user_rollback",
  category:"preference",
  canonicalKey:"pref:desk",
  summary:"Uses a cedar desk for study",
  keywords:"cedar desk study",
  confidence:0.9,
  importance:7,
  sourceQuote:"I use a cedar desk"
 });
 assert.ok(legacy.memory);
 await memoryService.migrateLegacyMemories("user_rollback");
 const before=await memoryService.list("user_rollback");
 assert.equal(before.length,1);
 const corrected=await memoryService.correct("user_rollback",before[0].id,"Uses a walnut desk for study");
 assert.equal(corrected.ok,true);
 const correctedAgain=await memoryService.correct("user_rollback",corrected.memory!.id,"Uses an oak desk for study");
 assert.equal(correctedAgain.ok,true);

 process.env.ONE_AI_MEMORY_SERVICE_V2="0";
 const fallback=await memoryService.list("user_rollback");
 assert.equal(fallback.length,1);
 assert.match(fallback[0].content,/oak desk/);
 process.env.ONE_AI_MEMORY_SERVICE_V2="1";

 const current=await memoryService.search("user_rollback","oak desk",5);
 assert.equal(current.memories.length,1);
 const deleted=await memoryService.delete("user_rollback",current.memories[0].id);
 assert.equal(deleted.ok,true);

 process.env.ONE_AI_MEMORY_SERVICE_V2="0";
 const afterDelete=await memoryService.list("user_rollback");
 assert.equal(afterDelete.length,0);
 process.env.ONE_AI_MEMORY_SERVICE_V2="1";

 // Edits and deletes performed during rollback mode must also update the canonical ledger.
 const secondLegacy=aiMemoryStore.upsertMemory({
  userId:"user_rollback_ops",category:"project",canonicalKey:"project:library",
  summary:"Building a private reading library",keywords:"private reading library",
  confidence:0.9,importance:7,sourceQuote:"I am building a private reading library"
 });
 assert.ok(secondLegacy.memory);
 await memoryService.migrateLegacyMemories("user_rollback_ops");
 process.env.ONE_AI_MEMORY_SERVICE_V2="0";
 const correctedInFallback=await memoryService.correct("user_rollback_ops",secondLegacy.memory!.id,"Building a multilingual reading library");
 assert.equal(correctedInFallback.ok,true);
 process.env.ONE_AI_MEMORY_SERVICE_V2="1";
 const afterFallbackCorrection=await memoryService.search("user_rollback_ops","multilingual reading library",5);
 assert.equal(afterFallbackCorrection.memories.length,1);
 assert.match(afterFallbackCorrection.memories[0].content,/multilingual/);

 process.env.ONE_AI_MEMORY_SERVICE_V2="0";
 const deleteInFallback=await memoryService.delete("user_rollback_ops",secondLegacy.memory!.id);
 assert.equal(deleteInFallback.ok,true);
 process.env.ONE_AI_MEMORY_SERVICE_V2="1";
 assert.equal((await memoryService.search("user_rollback_ops","multilingual reading library",5)).memories.length,0);

 const thirdLegacy=aiMemoryStore.upsertMemory({
  userId:"user_rollback_ops",category:"preference",canonicalKey:"pref:paper",
  summary:"Prefers cream paper for long reading",keywords:"cream paper long reading",
  confidence:0.9,importance:6,sourceQuote:"I prefer cream paper"
 });
 assert.ok(thirdLegacy.memory);
 await memoryService.migrateLegacyMemories("user_rollback_ops");
 process.env.ONE_AI_MEMORY_SERVICE_V2="0";
 const forgotten=await memoryService.forgetMatching("user_rollback_ops","cream paper");
 assert.equal(forgotten,1);
 process.env.ONE_AI_MEMORY_SERVICE_V2="1";
 assert.equal((await memoryService.search("user_rollback_ops","cream paper long reading",5)).memories.length,0);
});

test("MemoryService preserves provenance and expires facts from recall",async()=>{
 const remembered=await memoryService.remember({
  userId:"user_expiry",
  content:"Temporary browser research note about cedar acoustics",
  category:"note",
  source:"tool:web_research",
  confidence:0.92,
  importance:6,
  expiresAt:Date.now()+60_000
 });
 assert.equal(remembered.ok,true);
 assert.equal(remembered.memory?.source,"tool:web_research");
 assert.equal(remembered.memory?.confidence,0.92);
 assert.equal(remembered.memory?.status,"active");
 assert.ok((remembered.memory?.createdAt||0)>0);
 assert.ok((remembered.memory?.expiresAt||0)>Date.now());

 const row=listPersistentFacts("user_expiry")[0];
 assert.ok(row?.id);
 getRuntimeDb().prepare("UPDATE persistent_memory_facts SET expires_at = ? WHERE id = ? AND user_id = ?")
  .run(Date.now()-1000,row.id,"user_expiry");
 assert.equal(listPersistentFacts("user_expiry").length,0);
 const expired=await memoryService.search("user_expiry","cedar acoustics",5);
 assert.equal(expired.memories.length,0);
});

test("MemoryService enforces owner isolation and rejects guest storage",async()=>{
 const alpha=await memoryService.remember({userId:"user_alpha",content:"Private orchid greenhouse schedule",category:"project",canonicalKey:"project:orchid"});
 const beta=await memoryService.search("user_beta","orchid greenhouse schedule",5);
 assert.equal(alpha.ok,true);
 assert.equal(beta.memories.length,0);
 const guest=await memoryService.remember({userId:"guest",content:"Shared guest preference must never persist",category:"preference"});
 assert.equal(guest.ok,false);
 assert.equal(guest.error,"guest_memory_forbidden");
 await memoryService.migrateLegacyMemories("guest");
 const guestList=await memoryService.list("guest");
 assert.equal(guestList.length,0);
 closeRuntimeDb();
});

test("PersistentMemory upgrades an old SQLite facts table before creating status indexes",()=>{
 const legacyPath=path.join(root,"legacy_pre_v2.db");
 const oldDb=new DatabaseSync(legacyPath);
 oldDb.exec(`
  CREATE TABLE persistent_memory_facts (
   id TEXT PRIMARY KEY,
   user_id TEXT NOT NULL,
   content TEXT NOT NULL,
   category TEXT NOT NULL DEFAULT 'note',
   source TEXT NOT NULL DEFAULT 'user',
   confidence REAL NOT NULL DEFAULT 0.9,
   embedding_blob BLOB,
   created_at INTEGER NOT NULL,
   updated_at INTEGER NOT NULL,
   expires_at INTEGER
  );
  CREATE INDEX idx_persistent_memory_facts_user ON persistent_memory_facts (user_id, updated_at DESC);
 `);
 oldDb.prepare(`INSERT INTO persistent_memory_facts
  (id,user_id,content,category,source,confidence,created_at,updated_at,expires_at)
  VALUES (?,?,?,?,?,?,?,?,NULL)`).run("old_fact_1","user_old","Old schema fact about cedar notebooks","note","legacy",0.9,100,100);
 oldDb.close();
 process.env.EARTH_ONE_AI_DB_FILE=legacyPath;
 closeRuntimeDb();
 const migrated=listPersistentFacts("user_old");
 assert.equal(migrated.length,1);
 assert.equal(migrated[0].id,"old_fact_1");
 assert.equal(migrated[0].status,"active");
 assert.equal(migrated[0].canonicalKey,"");
 closeRuntimeDb();
});
