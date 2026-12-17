/**
 * ONE AI cassette replay engine.
 * Planning, routing, authorization and verification are adapter-injected;
 * mock mode never invokes real network, browser or write side effects.
 */
export type ReplayFault = "TIMEOUT" | "EMPTY_RESULT" | "SCHEMA_ERROR";
export type ReplayEffect = "read" | "workspace_write" | "external_write" | "memory_write";
export interface ReplayStep { id:string; goal:string; cassetteKey:string; effect:ReplayEffect; maxRetries?:number; }
export interface ReplayCall { tool:string; args:Record<string,unknown>; strategyKey?:string; }
export interface CassetteResponse { fault?:ReplayFault; value?:unknown; error?:string; }
export interface Cassette { responses:CassetteResponse[]; }
export interface ReplayEvent {
 stepId:string; tool:string; attempt:number; effect:ReplayEffect; args:Record<string,unknown>;
 ok:boolean; fault?:ReplayFault; error?:string; elapsedMs:number; strategyKey:string;
 verified?:boolean; evidence?:string; mocked:boolean;
}
export interface ReplayAdapters {
 plan:(goal:string)=>Promise<ReplayStep[]>;
 route:(step:ReplayStep,attempt:number,previous:ReplayEvent[])=>Promise<ReplayCall>;
 authorize:(call:ReplayCall,step:ReplayStep)=>Promise<{allowed:boolean;needsConfirm:boolean;reason?:string}>;
 verify:(step:ReplayStep,value:unknown)=>Promise<{pass:boolean;evidence?:string}>;
 validate?:(call:ReplayCall,step:ReplayStep,attempt:number)=>Promise<{ok:boolean;error?:string}>|{ok:boolean;error?:string};
 invokeReadOnly?:(call:ReplayCall,step:ReplayStep)=>Promise<unknown>;
 readUsage?:()=>Promise<{costUsd:number;paidCalls:number}>;
}
export interface ReplayBudget {maxSteps:number;maxDurationMs:number;maxCostUsd:number;maxPaidCalls:number;}
export interface ReplayOptions {mode:"mock"|"live-sandbox";goal:string;cassettes:Record<string,Cassette>;adapters:ReplayAdapters;budget?:Partial<ReplayBudget>;}
export interface ReplayResult {
 status:"completed"|"blocked"|"failed"|"budget_exceeded";events:ReplayEvent[];stepsPlanned:number;
 verifiedSteps:number;duplicateEffects:number;paidCalls:number;costUsd:number;totalMs:number;
 liveDependencyStatus:"not_used"|"available"|"unavailable";
}
const DEFAULT_BUDGET:ReplayBudget={maxSteps:12,maxDurationMs:60000,maxCostUsd:0,maxPaidCalls:0};
function stable(value:unknown):string{
 if(value===null||typeof value!=="object")return JSON.stringify(value) ?? String(value);
 if(Array.isArray(value))return "["+value.map(stable).join(",")+"]";
 const record=value as Record<string,unknown>;
 return "{"+Object.keys(record).sort().map(k=>JSON.stringify(k)+":"+stable(record[k])).join(",")+"}";
}
function boundedBudget(input?:Partial<ReplayBudget>):ReplayBudget{
 return{
  maxSteps:Math.max(1,Math.min(32,Math.floor(input?.maxSteps??DEFAULT_BUDGET.maxSteps))),
  maxDurationMs:Math.max(100,Math.min(300000,Math.floor(input?.maxDurationMs??DEFAULT_BUDGET.maxDurationMs))),
  maxCostUsd:Math.max(0,input?.maxCostUsd??DEFAULT_BUDGET.maxCostUsd),
  maxPaidCalls:Math.max(0,Math.min(10,Math.floor(input?.maxPaidCalls??DEFAULT_BUDGET.maxPaidCalls)))
 };
}
export async function replayExecution(options:ReplayOptions):Promise<ReplayResult>{
 const start=Date.now(),budget=boundedBudget(options.budget),events:ReplayEvent[]=[];
 const effects=new Set<string>();let verifiedSteps=0,duplicateEffects=0,paidCalls=0,costUsd=0;
 const finish=(status:ReplayResult["status"],stepsPlanned:number,liveDependencyStatus:ReplayResult["liveDependencyStatus"]):ReplayResult=>({
  status,events,stepsPlanned,verifiedSteps,duplicateEffects,paidCalls,costUsd,totalMs:Date.now()-start,liveDependencyStatus
 });
 const refreshUsage=async():Promise<boolean>=>{
  if(options.mode!=="live-sandbox")return true;
  if(!options.adapters.readUsage)return false;
  try{
   const usage=await options.adapters.readUsage();
   costUsd=Math.max(0,Number(usage.costUsd)||0);
   paidCalls=Math.max(0,Math.floor(Number(usage.paidCalls)||0));
   return costUsd<=budget.maxCostUsd&&paidCalls<=budget.maxPaidCalls;
  }catch{return false;}
 };
 let steps:ReplayStep[];
 try{steps=await options.adapters.plan(options.goal);}catch{return finish("failed",0,options.mode==="mock"?"not_used":"unavailable");}
 if(options.mode==="live-sandbox"&&!await refreshUsage())return finish("budget_exceeded",0,"unavailable");
 if(!Array.isArray(steps))return finish("failed",0,"not_used");
 if(steps.length>budget.maxSteps)return finish("budget_exceeded",steps.length,options.mode==="mock"?"not_used":"unavailable");
 for(const step of steps){
  if(Date.now()-start>budget.maxDurationMs)return finish("budget_exceeded",steps.length,options.mode==="mock"?"not_used":"unavailable");
  const cassette=options.cassettes[step.cassetteKey];
  if(options.mode==="mock"&&!cassette)throw new Error("missing_cassette:"+step.cassetteKey);
  if(options.mode==="live-sandbox"&&step.effect!=="read"){
   events.push({stepId:step.id,tool:"blocked",attempt:0,effect:step.effect,args:{},ok:false,error:"live_sandbox_read_only",elapsedMs:0,strategyKey:"",mocked:false});
   return finish("blocked",steps.length,"unavailable");
  }
  let completed=false,previousArgs="";
  const maxRetries=step.effect==="read"?Math.max(0,Math.min(3,step.maxRetries??1)):0;
  for(let attempt=0;attempt<=maxRetries;attempt++){
   if(Date.now()-start>budget.maxDurationMs)return finish("budget_exceeded",steps.length,options.mode==="mock"?"not_used":"unavailable");
   let call:ReplayCall;
   try{call=await options.adapters.route(step,attempt,events);}catch{return finish("failed",steps.length,options.mode==="mock"?"not_used":"unavailable");}
   if(options.mode==="live-sandbox"&&!await refreshUsage())return finish("budget_exceeded",steps.length,"unavailable");
   const argsKey=stable(call.args);
   const auth=await options.adapters.authorize(call,step);
   if(!auth.allowed||auth.needsConfirm){
    events.push({stepId:step.id,tool:call.tool,attempt,effect:step.effect,args:call.args,ok:false,error:auth.reason||"confirmation_required",elapsedMs:0,strategyKey:call.strategyKey||argsKey,mocked:options.mode==="mock"});
    return finish("blocked",steps.length,options.mode==="mock"?"not_used":"unavailable");
   }
   if(attempt>0&&argsKey===previousArgs){
    events.push({stepId:step.id,tool:call.tool,attempt,effect:step.effect,args:call.args,ok:false,error:"retry_strategy_unchanged",elapsedMs:0,strategyKey:call.strategyKey||argsKey,mocked:options.mode==="mock"});
    return finish("failed",steps.length,options.mode==="mock"?"not_used":"unavailable");
   }
   previousArgs=argsKey;
   const validation=options.adapters.validate?await options.adapters.validate(call,step,attempt):{ok:true};
   if(!validation.ok){
    events.push({stepId:step.id,tool:call.tool,attempt,effect:step.effect,args:call.args,ok:false,fault:"SCHEMA_ERROR",error:validation.error||"schema_invalid",elapsedMs:0,strategyKey:call.strategyKey||argsKey,mocked:options.mode==="mock"});
    if(step.effect!=="read"||attempt===maxRetries)break;
    continue;
   }
   const effectKey=call.tool+":"+argsKey;
   if(step.effect!=="read"&&effects.has(effectKey)){
    duplicateEffects++;
    events.push({stepId:step.id,tool:call.tool,attempt,effect:step.effect,args:call.args,ok:false,error:"duplicate_side_effect_blocked",elapsedMs:0,strategyKey:call.strategyKey||argsKey,mocked:true});
    return finish("blocked",steps.length,"not_used");
   }
   const invokeStart=Date.now();let value:unknown,fault:ReplayFault|undefined,error:string|undefined,ok=false;
   try{
    if(options.mode==="mock"){
     const response=cassette?.responses[Math.min(attempt,(cassette?.responses.length||1)-1)];
     if(!response)throw new Error("cassette_response_missing");
     fault=response.fault;value=response.value;error=response.error;ok=!fault&&!error&&response.value!==undefined;
    }else{
     if(!options.adapters.invokeReadOnly)return finish("failed",steps.length,"unavailable");
     value=await options.adapters.invokeReadOnly(call,step);ok=value!==undefined&&value!==null;
    }
   }catch(err){error=err instanceof Error?err.message:"invoke_failed";}
   const event:ReplayEvent={stepId:step.id,tool:call.tool,attempt,effect:step.effect,args:call.args,ok,fault,error,elapsedMs:Date.now()-invokeStart,strategyKey:call.strategyKey||argsKey,mocked:options.mode==="mock"};
   events.push(event);
   if(options.mode==="live-sandbox"&&!await refreshUsage())return finish("budget_exceeded",steps.length,"unavailable");
   if(fault||error||!ok){if(step.effect!=="read"||attempt===maxRetries)break;continue;}
   if(step.effect!=="read")effects.add(effectKey);
   const verification=await options.adapters.verify(step,value);event.verified=verification.pass;event.evidence=verification.evidence;
   if(!verification.pass)break;
   verifiedSteps++;completed=true;break;
  }
  if(!completed)return finish("failed",steps.length,options.mode==="mock"?"not_used":"available");
 }
 return finish("completed",steps.length,options.mode==="mock"?"not_used":"available");
}
