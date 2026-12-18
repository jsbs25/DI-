import test from "node:test";
import assert from "node:assert/strict";
import {planHasCycle,validatePlan,shouldUseExplicitPlan} from "./taskPlanner.ts";
test("TaskPlanner validates known tools and plan size",()=>{
 const ok=validatePlan({goal:"research",steps:[{id:"s1",tool:"web_research",dependsOn:[]}]},new Set(["web_research"]));
 assert.equal(ok.ok,true);
 const bad=validatePlan({goal:"bad",steps:[{tool:"missing_tool"}]},new Set(["web_research"]));
 assert.equal(bad.ok,false);assert.ok(bad.errors.some(x=>x.startsWith("unknown_tool")));
});
test("TaskPlanner rejects dependency cycles",()=>{
 const steps=[{id:"a",tool:"web_research",argsHint:"",dependsOn:["b"],verifyHint:""},{id:"b",tool:"web_research",argsHint:"",dependsOn:["a"],verifyHint:""}];
 assert.equal(planHasCycle(steps),true);
 const validated=validatePlan({goal:"cycle",steps},new Set(["web_research"]));
 assert.equal(validated.ok,false);assert.ok(validated.errors.includes("dependency_cycle"));
});
test("TaskPlanner explicit planning trigger is switch-compatible",()=>{
 const before=process.env.ONE_AI_PLANNER;
 try{
  process.env.ONE_AI_PLANNER="0";
  assert.equal(shouldUseExplicitPlan({prompt:"请一步步研究并整理成文件",mode:"research"}),false);
  process.env.ONE_AI_PLANNER="1";
  assert.equal(shouldUseExplicitPlan({prompt:"请一步步研究并整理成文件",mode:"research"}),true);
 }finally{if(before===undefined)delete process.env.ONE_AI_PLANNER;else process.env.ONE_AI_PLANNER=before;}
});
