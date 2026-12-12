// Exécuter depuis la racine avec une base et une instance Temporal de test dédiées.
import {spawn} from "node:child_process";
import {once} from "node:events";
import {createServer} from "node:http";
import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import {seedOrders,payloadOf} from "../src/demo.ts";
import * as Y from "yjs";
import {WebsocketProvider} from "y-websocket";

import {signup} from "./session.mjs";
let session;
const addr = "127.0.0.1:38081";
const base = "http://" + addr + "/api";
const token = crypto.randomUUID();
let server, provider, reads=0;
const model = createServer(async (req,res)=>{
  let data="";
  for await (const chunk of req) data+=chunk;
  const {messages,tools}=JSON.parse(data);
  const last = messages.at(-1);
  let reply;
  if (last.role === "tool") {
    assert.equal(JSON.parse(last.content)[0].state,"ready");
    reads++;
    reply={content:JSON.stringify({result:"ready"})};
  } else {
    assert.equal(tools[0].function.name,"lookup");
    reply={tool_calls:[{id:"find",type:"function",function:{name:"lookup",arguments:JSON.stringify({field:"order",value:"42"})}}]};
  }
  res.end(JSON.stringify({choices:[{message:{role:"assistant",...reply}}]}));
});
async function wait(check){
  for(let i=0;i<150;i++){ if(await check()) return; await sleep(100); }
  throw Error("Délai dépassé");
}
async function start(project=""){
  server=spawn("target/debug/plateau-server",[],{stdio:"inherit",env:{...process.env,PLATEAU_ADDR:addr,
    TEMPORAL_ADDRESS:"127.0.0.1:37233",DATABASE_URL:"postgres://plateau:plateau@127.0.0.1:35432/plateau",
    PLATEAU_INBOUND_TOKEN:token,PLATEAU_LLM_PROJECT:project,PLATEAU_LLM_MODEL:"fixture",
    PLATEAU_LLM_URL:"http://127.0.0.1:38082/chat",PLATEAU_LLM_KEY:""}});
  session ??= await signup(base);
  await wait(()=>session.request(base+"/engine").then(r=>r.json()).then(v=>v.ready).catch(()=>false));
}
const post=(path,obj,auth=token)=>session.request(base+path,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+auth},body:JSON.stringify(obj)});
try{
  model.listen(38082,"127.0.0.1");
  await start();
  const {id}=await (await post("/projects",{name:"Test dynamique"})).json();
  assert.ok(id);
  server.kill();
  await once(server,"exit");
  await start(id);
  const doc=new Y.Doc();
  provider=new WebsocketProvider("ws://"+addr+"/ws",id,doc,session.options);
  await wait(()=>provider.synced);
  const cards=doc.getMap("cards"),wires=doc.getMap("wires"),live=doc.getMap("live"),runs=doc.getMap("runs");
  const add=(id,kind,config={})=>cards.set(id,{id,kind,label:id,x:0,y:0,config});
  const link=(source,target,sourcePort="out")=>wires.set(source+target,{id:source+target,source,target,sourcePort,targetPort:"in"});
  doc.transact(()=>{
    add("f","form",{receive:true});add("map","map_fields",{mapping:"qty = cart.qty"});
    add("branch","condition",{rule:"input.qty == 2"});add("h","human_approval",{notice:"Commande {{event.order}}"});
    add("send","email",{to:"{{event.customer.email}}",subject:"Suivi {{event.order}}",body:"Quantité {{cards.map.out.qty}}"});
    add("db","postgres");add("mail","inbound_email",{receive:true});add("ai","agent",{mode:"llm",lookup_card:"db"});
    link("f","map");link("map","branch");link("branch","h","yes");link("h","send","approved");link("f","db");link("mail","ai");
  });
  await wait(async()=> (await (await session.request(base+"/projects/"+id+"/canvas")).json()).cards.length===8);
  const path="/inbound/"+id+"/";
  assert.equal((await post(path+"f",{x:1},"bad")).status,401);
  const submitted=await post(path+"f",{cart:{qty:2},customer:{email:"test@example.org"},order:42,state:"ready"});
  assert.equal(submitted.status,202);
  const {runId}=await submitted.json();
  await wait(()=>live.get("card:h")?.status==="waiting" || runs.get(runId)?.status==="error");
  assert.equal(live.get("card:h")?.message,"Commande 42");
  assert.ok(!live.has("card:send"));
  assert.ok((await post("/projects/"+id+"/runs/"+runId+"/decision",{cardId:"h",approved:true})).ok);
  await wait(()=>runs.get(runId)?.status==="ok");
  assert.equal(live.get("card:send")?.status,"ok");
  assert.ok(live.get("wire:fmap").fields.includes("cart.qty"));
  const incomplete=await (await post(path+"f",{order:13})).json();
  await wait(()=>runs.get(incomplete.runId)?.status==="error");
  assert.match(live.get("card:map").message,/absent/);
  assert.equal(live.get("card:send").runId,runId);
  const mail=await post(path+"mail",{from:"test@example.org",text:"Order 42?"});
  const next=await mail.json();
  await wait(()=>["ok","error"].includes(runs.get(next.runId)?.status));
  assert.equal(runs.get(next.runId).status,"ok",JSON.stringify(runs.get(next.runId)));
  assert.equal(reads,1);
  assert.equal(live.get("card:ai").sample.result,"ready");
  const zones=doc.getMap("zones");
  seedOrders({cards,wires,zones,transact:fn=>doc.transact(fn)});
  await wait(async()=> (await (await session.request(base+"/projects/"+id+"/canvas")).json()).cards.length===13);
  const payload=payloadOf(cards.get("order"));
  for (const total of [85,20]) {
    payload.panier.total=total;
    const run=await (await post("/projects/"+id+"/runs",{trigger:"order",payload})).json();
    if(total>=50){
      await wait(()=>live.get("card:review")?.status==="waiting");
      assert.deepEqual([...runs.get(run.runId).zoneIds].sort(),["intake","outbox","routing"]);
      assert.ok((await post("/projects/"+id+"/runs/"+run.runId+"/decision",{cardId:"review",approved:true})).ok);
    }
    await wait(()=>runs.get(run.runId)?.status==="ok");
    assert.equal(live.get("card:confirm").runId,run.runId);
  }
  const configure=async patch=>{
    zones.set("routing",{...zones.get("routing"),...patch});
    await wait(async()=>{
      const snapshot=await (await session.request(base+"/projects/"+id+"/canvas")).json();
      const zone=snapshot.zones.find(z=>z.id==="routing");
      return zone && Object.keys(patch).every(k=>zone[k]===patch[k]);
    });
  };
  const submit=async()=> (await (await post("/projects/"+id+"/runs",{trigger:"order",payload})).json()).runId;
  const previous=live.get("card:confirm").runId;
  for(const settings of [{eventRule:"input.panier.total >= 50"},{eventRule:"",paused:true}]){
    await configure(settings);
    const run=await submit();
    await wait(()=>runs.get(run)?.status==="ok");
    assert.equal(live.get("card:confirm").runId,previous);
  }
  await configure({paused:false});
  payload.panier.total=60;
  const active=await submit();
  await wait(()=>live.get("card:review")?.runId===active && live.get("card:review")?.status==="waiting");
  const stopped=await (await post("/projects/"+id+"/stop",{zoneId:"routing"})).json();
  assert.equal(stopped.stopped,1);
  await wait(()=>runs.get(active)?.status==="stopped");
  console.log("OK · abonnement, seuil, pause, reprise et arrêt depuis la zone de traitement");
  console.log("OK · réception, projection, condition, validation, boîte d’envoi, outil et modèle simulé");
} finally {
  provider?.destroy();
  provider?.doc.destroy();
  server?.kill();
  model.close();
}
