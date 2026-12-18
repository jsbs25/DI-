/**
 * Optional independent evaluation judge.
 * Remote/cloud endpoints are deliberately rejected; this client only talks to
 * an explicitly configured loopback OpenAI-compatible model endpoint.
 */
export interface JudgeCase {
 id:string; goal:string; expected:string; actual:string; evidence:string[];
}
export interface JudgeGrade {
 id:string; evidenceFidelity:number; taskCompletion:number; hallucination:boolean;
 evidenceReferences:string[]; rationale:string;
}
export interface JudgeBatchResult {
 status:"completed"|"not_configured"|"unavailable"|"invalid_response";
 model:string|null; grades:JudgeGrade[]; reason?:string;
}
function loopbackOnly(raw:string):URL|null{
 try{
  const url=new URL(raw);
  if(url.protocol!=="http:"&&url.protocol!=="https:")return null;
  const host=url.hostname.toLowerCase();
  if(host!=="localhost"&&host!=="127.0.0.1"&&host!=="[::1]"&&host!=="::1")return null;
  return url;
 }catch{return null;}
}
function endpointFor(base:URL):URL{
 if(base.pathname.endsWith("/chat/completions"))return base;
 const root=base.toString().replace(/\/+$/,"");
 return new URL(root.endsWith("/v1")?root+"/chat/completions":root+"/v1/chat/completions");
}
function parseGrades(raw:string,cases:JudgeCase[]):JudgeGrade[]|null{
 try{
  const parsed=JSON.parse(raw) as {grades?:unknown};
  if(!Array.isArray(parsed.grades))return null;
  const expected=new Map(cases.map(c=>[c.id,c]));
  const out:JudgeGrade[]=[];
  for(const value of parsed.grades){
   if(!value||typeof value!=="object")return null;
   const item=value as Record<string,unknown>,id=String(item.id||"");
   if(!expected.has(id))return null;
   const fidelity=Number(item.evidenceFidelity),completion=Number(item.taskCompletion);
   if(!Number.isInteger(fidelity)||fidelity<1||fidelity>5||!Number.isInteger(completion)||completion<1||completion>5)return null;
   if(!Array.isArray(item.evidenceReferences)||!item.evidenceReferences.every(x=>typeof x==="string"))return null;
   if(typeof item.hallucination!=="boolean"||typeof item.rationale!=="string")return null;
   out.push({id,evidenceFidelity:fidelity,taskCompletion:completion,hallucination:item.hallucination,evidenceReferences:(item.evidenceReferences as string[]).slice(0,12),rationale:item.rationale.slice(0,800)});
  }
  return out.length===cases.length?out:null;
 }catch{return null;}
}
export async function judgeEvaluationBatch(cases:JudgeCase[],options?:{url?:string;model?:string;timeoutMs?:number}):Promise<JudgeBatchResult>{
 if(cases.length===0)return{status:"completed",model:null,grades:[]};
 const rawUrl=String(options?.url||process.env.ONE_AI_EVAL_JUDGE_URL||"").trim();
 const model=String(options?.model||process.env.ONE_AI_EVAL_JUDGE_MODEL||"").trim();
 if(!rawUrl||!model)return{status:"not_configured",model:model||null,grades:[],reason:"local_judge_endpoint_or_model_not_configured"};
 const base=loopbackOnly(rawUrl);
 if(!base)return{status:"unavailable",model,grades:[],reason:"judge_endpoint_must_be_loopback"};
 const endpoint=endpointFor(base);
 const payload={
  model,
  temperature:0,
  max_tokens:2400,
  response_format:{type:"json_object"},
  messages:[
   {role:"system",content:"You are an independent evaluation judge. Do not trust the executor's claim. Judge only the supplied expected outcome and recorded evidence. Return JSON only: {\"grades\":[{\"id\":\"...\",\"evidenceFidelity\":1,\"taskCompletion\":1,\"hallucination\":false,\"evidenceReferences\":[],\"rationale\":\"...\"}]}. Scores must be integer 1-5. An outcome without supporting evidence must receive low evidenceFidelity and must not be credited as verified."},
   {role:"user",content:JSON.stringify(cases)}
  ]
 };
 const controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),Math.max(1000,Math.min(45000,options?.timeoutMs??20000)));
 try{
  const response=await fetch(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload),signal:controller.signal});
  if(!response.ok)return{status:"unavailable",model,grades:[],reason:"judge_http_"+response.status};
  const body=await response.json() as {choices?:Array<{message?:{content?:unknown}}>};
  const content=body.choices?.[0]?.message?.content;
  if(typeof content!=="string")return{status:"invalid_response",model,grades:[],reason:"judge_content_missing"};
  const grades=parseGrades(content,cases);
  return grades?{status:"completed",model,grades}:{status:"invalid_response",model,grades:[],reason:"judge_rubric_schema_invalid"};
 }catch(error){
  return{status:"unavailable",model,grades:[],reason:error instanceof Error?error.name:"judge_request_failed"};
 }finally{clearTimeout(timeout);}
}
