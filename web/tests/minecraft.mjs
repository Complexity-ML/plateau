// Connecteur Minecraft branché comme un serveur MCP quelconque : ses outils deviennent des cartes
// (titres lisibles, Observer en lecture, Aller à en écriture) et l'erreur du bot remonte sur la carte.
// Sans serveur Minecraft ici : le bot vise un port fermé. Exécuter depuis la racine, avec le dépôt
// github.com/Complexity-ML/minecraft-mcp cloné à côté (ou MINECRAFT_MCP_DIR) et ses dépendances installées.
import {spawn} from "node:child_process";
import assert from "node:assert/strict";
import {setTimeout as sleep} from "node:timers/promises";
import * as Y from "yjs";
import {WebsocketProvider} from "y-websocket";
import {signup} from "./session.mjs";

const addr="127.0.0.1:38097", base="http://"+addr+"/api";
const key="cle-minecraft-"+crypto.randomUUID();
async function wait(check){
  for(let i=0;i<300;i++){ if(await check()) return; await sleep(100); }
  throw Error("Délai dépassé");
}
let server,connector,provider;
try{
  connector=spawn("node",[(process.env.MINECRAFT_MCP_DIR??"../minecraft-mcp")+"/server.mjs"],{stdio:"inherit",env:{...process.env,PORT:"38098",
    MINECRAFT_MCP_KEY:key,MINECRAFT_HOST:"127.0.0.1",MINECRAFT_PORT:"38099"}});
  server=spawn("target/debug/plateau-server",[],{stdio:"inherit",env:{...process.env,PLATEAU_ADDR:addr,
    TEMPORAL_ADDRESS:process.env.TEMPORAL_ADDRESS??"127.0.0.1:37233",
    DATABASE_URL:process.env.DATABASE_URL??"postgres://plateau:plateau@127.0.0.1:35432/plateau",
    PLATEAU_ALLOW_PRIVATE_SERVICES:"1",PLATEAU_SECRET_KEY:"0123456789abcdef0123456789abcdef-test"}});
  const session=await signup(base);
  await wait(()=>session.request(base+"/engine").then(r=>r.json()).then(v=>v.ready).catch(()=>false));
  const post=(path,obj,method="POST")=>session.request(base+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(obj)});

  const wrong=await post("/services",{name:"Minecraft",kind:"mcp",url:"http://127.0.0.1:38098/mcp",token:"mauvaise-cle-0000000"});
  assert.equal(wrong.status,400,"mauvaise clé refusée");
  const res=await post("/services",{name:"Minecraft",kind:"mcp",url:"http://127.0.0.1:38098/mcp",token:key});
  assert.equal(res.status,200,await res.clone().text());
  const svc=await res.json();
  assert.equal(svc.total,17,"17 outils sans serveur Minecraft (actions, souris, touches ; pas de commandes)");

  const {id}=await (await post("/projects",{name:"Test Minecraft"})).json();
  assert.ok((await post(`/projects/${id}/environments/${svc.id}`,{},"PUT")).ok);
  const palette=await (await session.request(base+`/projects/${id}/palette`)).json();
  const ops=palette.sources[0].cards;
  const by=(l)=>ops.find(c=>c.label===l);
  assert.deepEqual(ops.map(c=>c.label).sort(),["Aller à","Aller à droite","Aller à gauche","Avancer","Clic droit","Clic gauche","Fabriquer",
    "Miner","Objet en main","Observer","Parler","Reculer","Regarder","S'accroupir","Sauter","Sprinter","Stop"]);
  assert.equal(by("Avancer").kind,"source_write");
  assert.equal(by("Observer").kind,"source_action");
  assert.equal(by("Stop").kind,"source_action");
  assert.equal(by("Aller à").kind,"source_write");

  const doc=new Y.Doc();
  provider=new WebsocketProvider("ws://"+addr+"/ws",id,doc,session.options);
  await wait(()=>provider.synced);
  const cards=doc.getMap("cards"),wires=doc.getMap("wires"),live=doc.getMap("live"),runs=doc.getMap("runs");
  doc.transact(()=>{
    cards.set("t",{id:"t",kind:"manual",label:"Départ",x:0,y:0,config:{}});
    cards.set("o",{id:"o",kind:"source_action",label:"Observer",x:200,y:0,config:by("Observer").config});
    wires.set("to",{id:"to",source:"t",sourcePort:"out",target:"o",targetPort:"in"});
  });
  await sleep(300);
  const run=await (await post(`/projects/${id}/runs`,{trigger:"t",payload:{}})).json();
  assert.ok(run.runId,JSON.stringify(run));
  await wait(()=>["ok","error"].includes(runs.get(run.runId)?.status));
  const card=JSON.stringify(live.get("card:o"));
  assert.equal(runs.get(run.runId).status,"error");
  assert.ok(card.includes("injoignable"),"le message du bot remonte : "+card);
  console.log("OK · Minecraft en MCP (17 cartes : actions, souris, touches ; erreur du bot visible)");
  process.exitCode=0;
}finally{
  provider?.destroy();
  server?.kill();
  connector?.kill();
  setTimeout(()=>process.exit(),200);
}
