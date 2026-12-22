#!/usr/bin/env node
"use strict";
const http=require("node:http"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),O=require("./orchestrator.js");
const envFile=path.join(__dirname,".env");
if(fs.existsSync(envFile)) process.loadEnvFile(envFile);
const PORT=Number(process.env.PORT||8768),HOST="127.0.0.1",CSRF=crypto.randomBytes(32).toString("hex"),cfg=O.config();let busy=false;
if(process.argv.length>2){
  if(process.argv[2]!=="--resume" || process.argv.length!==4) throw Error("Usage: node server.js [--resume report.json]");
  cfg.resume=JSON.parse(fs.readFileSync(process.argv[3],"utf8"));
  O.capturedAnswers(cfg.resume,cfg.models);
}
const files={"/":"index.html","/index.html":"index.html","/engine.js":"engine.js","/app.js":"app.js"};
const mime={".html":"text/html; charset=utf-8",".js":"application/javascript; charset=utf-8"};
function respond(res,status,data,type="application/json; charset=utf-8"){res.writeHead(status,{"Content-Type":type,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Content-Security-Policy":"default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});res.end(typeof data==="string"||Buffer.isBuffer(data)?data:JSON.stringify(data))}
function exact(s){return s==="127.0.0.1:"+PORT||s==="localhost:"+PORT}
function body(req){return new Promise((resolve,reject)=>{let chunks=[],bytes=0;req.on("data",b=>{bytes+=b.length;if(bytes>64*1024){reject(Error("Request too large"));req.destroy();return}chunks.push(b)});req.on("end",()=>{try{resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")))}catch{reject(Error("Invalid JSON"))}});req.on("error",reject)})}
const server=http.createServer(async(req,res)=>{if(!exact(req.headers.host))return respond(res,403,{error:"Local host only"});const pathname=new URL(req.url,"http://localhost").pathname;if(req.method==="GET"&&files[pathname])return respond(res,200,fs.readFileSync(path.join(__dirname,"dist",files[pathname])),mime[path.extname(files[pathname])]);
if(req.method==="GET"&&pathname==="/api/config")return respond(res,200,{enabled:cfg.enabled,judgeOnly:Boolean(cfg.resume),models:cfg.models.map(({label,id})=>({label,id})),estimate:O.estimate(cfg.models),csrf:CSRF});
if(req.method==="POST"&&pathname==="/api/run"){if(!req.headers.origin||!exact(req.headers.origin.replace(/^http:\/\//,""))||req.headers["x-local-session"]!==CSRF)return respond(res,403,{error:"Local session and same-origin confirmation required."});if(!String(req.headers["content-type"]||"").startsWith("application/json"))return respond(res,415,{error:"JSON only"});if(busy)return respond(res,409,{error:"One comparison at a time."});busy=true;try{const data=await body(req);const out=await O.run(data,cfg);return respond(res,200,out)}catch(e){return respond(res,400,{error:e.publicMessage||"Could not complete the run."})}finally{busy=false}}
return respond(res,404,{error:"Not found"})});server.requestTimeout=250000;server.listen(PORT,HOST,()=>console.log("AI Review Lab: http://"+HOST+":"+PORT+" • live mode "+(cfg.enabled?"enabled (explicit confirmation required)":"disabled; demo/manual available")));
