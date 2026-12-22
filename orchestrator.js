"use strict";
const E=require("./dist/engine.js");
const MAX_PROMPT=6000,MAX_RUBRIC=1200,MAX_CALLS=6;
const ANSWER_LIMITS={maxOutputTokens:1800,timeoutMs:75000,maxChars:12000};
const JUDGE_LIMITS={maxOutputTokens:4096,timeoutMs:150000,maxChars:32768};
function judgeLimits(id){
  return id==="nvidia/nemotron-3.5-lightning-free"
    ? {...JUDGE_LIMITS,maxOutputTokens:8192}
    : JUDGE_LIMITS;
}
function config(env=process.env){
  const key=env.AI_GATEWAY_API_KEY||"";
  return {models:E.MODELS,enabled:Boolean(key),key};
}

async function checkModelPricing(models,key,fetcher=fetch){
  let catalog;
  try {
    const response=await fetcher("https://ai-gateway.vercel.sh/v1/models?include_availability",{
      headers:{authorization:"Bearer "+key},redirect:"error",
      cache:"no-store",signal:AbortSignal.timeout(10000)
    });
    if(!response.ok) throw Error();
    const body=await response.json();
    const http=body.request_context_availability?.http;
    if((http?.status??http)!=="available"){
      throw requestError("Gateway HTTP access is unavailable or unknown"+reasonSuffix(http)+". No prompt was sent.");
    }
    catalog=body.data;
    if(!Array.isArray(catalog)) throw Error();
  } catch (error) {
    if(error.publicMessage) throw error;
    throw requestError("Could not verify Vercel pricing. No prompt was sent.");
  }
  const zero=value=>value===0 || (typeof value==="string" && /^0(?:[.]0+)?$/.test(value));
  const within=(value,limit)=>{
    if(typeof value!=="number" && !(typeof value==="string" && /^\d+(?:\.\d+)?$/.test(value))) return false;
    return Number(value)>=0 && Number(value)<=limit;
  };
  for(const {id} of models){
    const entry=catalog.find(m=>m?.id===id && m.type==="language");
    const eligibility=entry?.model_eligibility;
    if(eligibility?.status!=="eligible" || eligibility.evaluated_runtime!=="http"){
      throw requestError("Cannot verify HTTP eligibility for "+id+reasonSuffix(eligibility)+". No prompt was sent.");
    }
    const pricing=entry.pricing;
    if(id==="openai/gpt-4o-mini"){
      // Plain text only. No tools, priority service or fast routing requested.
      if(!within(pricing?.input,0.00000015) || !within(pricing?.output,0.0000006)
        || !within(pricing?.input_cache_read ?? pricing?.input,0.00000015)
        || (pricing?.request!==undefined && !zero(pricing.request))){
        throw requestError("Cannot verify approved GPT-4o mini prices. No prompt was sent.");
      }
      continue;
    }
    if(!zero(pricing?.input) || !zero(pricing?.output) || !Object.values(pricing).every(zero)){
      throw requestError("Cannot confirm zero pricing for "+id+". No prompt was sent.");
    }
  }
}

const answer=(model,body)=>({status:"ok",label:model.label,requestedModel:model.id,text:body.text,reportedModel:body.reportedModel||null,usage:body.usage||null,latencyMs:body.latencyMs??null,generationId:body.generationId??null,source:"API"});
function reasonSuffix(info){
  return typeof info?.reason==="string" && /^[a-z0-9_]{1,80}$/i.test(info.reason) ? " ("+info.reason+")" : "";
}
function safeError(e){return e?.publicMessage||"Model call failed; see provider dashboard. No retry was made."}
function failureDetails(error){
  const details={...error?.metadata,error:safeError(error)};
  if(error?.name==="TimeoutError") details.error="Gateway timeout. No retry was made.";
  if(error?.incomplete_details) details.incomplete_details=error.incomplete_details;
  return details;
}
function fail(model,error){return {status:"failed",label:model.label,requestedModel:model.id,text:"",reportedModel:null,...failureDetails(error)}}
function estimate(){
  return {note:"GPT-4o mini consumes Gateway credits. Check the $1 key budget in Vercel.",maxOutputTokens:ANSWER_LIMITS.maxOutputTokens,judgeMaxOutputTokensByModel:Object.fromEntries(E.MODELS.map(({id})=>[id,judgeLimits(id).maxOutputTokens])),estimatedWorstCaseUsd:null};
}
function requestError(message){return Object.assign(Error(message),{publicMessage:message})}
async function gateway({model,system,user,maxOutputTokens,key,timeoutMs=ANSWER_LIMITS.timeoutMs,maxChars=ANSWER_LIMITS.maxChars},fetcher=fetch){const start=Date.now(),resp=await fetcher("https://ai-gateway.vercel.sh/v1/responses",{method:"POST",headers:{authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify({model,input:[{role:"user",content:user}],instructions:system,max_output_tokens:maxOutputTokens,store:false}),signal:AbortSignal.timeout(timeoutMs)});if(!resp.ok)throw requestError("Gateway returned HTTP "+resp.status+". No automatic retry.");const data=await resp.json();
  const metadata={reportedModel:data.model||null,usage:data.usage||null,generationId:data.id||null,latencyMs:Date.now()-start};
  const reject=message=>Object.assign(requestError(message),{metadata});
  if(data.status && data.status!=="completed"){
    const reason=data.incomplete_details?.reason;
    const detail=reasonSuffix(data.incomplete_details) ? reason : null;
    const status=String(data.status).slice(0,60);
    const error=reject("Incomplete model response ("+status+(detail?", "+detail:"")+").");
    if(detail) error.incomplete_details={reason:detail};
    throw error;
  }
  const value=(Array.isArray(data.output)?data.output.flatMap(item=>Array.isArray(item.content)?item.content.filter(c=>c.type==="output_text").map(c=>c.text):[]):[]).join("\n")||data.output_text;if(typeof value!=="string"||!value.trim())throw reject("No usable text response.");
  if(value.length>maxChars)throw reject("Model response exceeded the local character limit.");
  if(data.model!==model)throw reject("Reported API model differs from requested model or is missing.");
  return {text:value,...metadata};
}

// Only the verified synthetic run is allowed. Never take answer text from a POST body.
const CAPTURE_HASH="75d36cbdbdd5fb536bad23e4d73c689e4a01eae7e97979f80df1cd46346e7f0c";
function capturedAnswers(report,models){
  const hash=require("node:crypto").createHash("sha256").update(JSON.stringify(report)).digest("hex");
  if(hash!==CAPTURE_HASH || report.prompt!==E.DEMO_PROMPT || report.rubric!=="" ||
    report.rows.some(({answer:a},i)=>a.status!=="ok" || a.requestedModel!==models[i].id || a.reportedModel!==models[i].id)){
    throw requestError("Expected the original unmodified synthetic live report (3). No prompt was sent.");
  }
  return report.rows.map(row=>row.answer);
}

async function run({prompt,rubric='',confirmed=false,judgeOnly=false},cfg,call=gateway,fetchCatalog=fetch){
  if(confirmed!==true)throw requestError("Confirm sending this prompt to all three model providers for review.");
  if(!cfg.enabled)throw requestError("Live execution disabled: set AI_GATEWAY_API_KEY on the local server.");
  if(judgeOnly!==Boolean(cfg.resume))throw requestError("Run mode changed. Reload and confirm again.");
  if(prompt!==E.DEMO_PROMPT || rubric!==""){
    throw requestError("Use Replay sample to restore the synthetic prompt and clear the rubric.");
  }
  const saved=judgeOnly ? capturedAnswers(cfg.resume,cfg.models) : null;
  await checkModelPricing(cfg.models,cfg.key,fetchCatalog);
  let calls=0;
  const ask=async (args,limits)=>{
    if(calls>=(judgeOnly?3:MAX_CALLS)) throw requestError("Call cap reached.");
    calls++;
    return call({...args,key:cfg.key,...limits});
  };
  const answers=saved ?? await Promise.all(cfg.models.map(async m=>{
    try{return answer(m,await ask({model:m.id,system:E.ANSWER_SYSTEM,user:prompt},ANSWER_LIMITS))}
    catch(e){return fail(m,e)}
  }));
  const judges=await Promise.all(cfg.models.map(async(m,i)=>{
    const base={judgeIndex:i,requestedModel:m.id,reviews:[]};
    if(E.pairs(i).some(k=>answers[k].status!=="ok")){
      return {...base,status:"skipped",error:"Peer answer missing"};
    }
    try{
      const p=E.judgePrompt(prompt,answers,i,rubric);
      const {text,...metadata}=await ask({model:m.id,system:p.system,user:p.user},judgeLimits(m.id));
      return {...base,...metadata,rawReview:text,...E.verifyJudge(text,answers,i)};
    }catch(e){return {...base,status:"failed",...failureDetails(e)}}
  }));
  return {
    ...E.summarize(prompt,answers,judges,judgeOnly?"resume":"live",rubric),
    ...(judgeOnly?{originalCallsAttempted:cfg.resume.callsAttempted,originalJudges:cfg.resume.judges}:{}),
    callsAttempted:calls,estimate:estimate()
  };
}
module.exports={config,estimate,run,gateway,capturedAnswers,MAX_PROMPT,MAX_RUBRIC};
