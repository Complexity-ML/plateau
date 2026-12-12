import { useEffect, useState } from "react";
import { api, type Project } from "./api";
import "./environments.css";

type Source = {
  id:string; name:string; kind:string; owned:boolean; managed:boolean; total:number;
  syncedAt:string|null; revision:number; error:string|null; projects:string[];
};
type Item = { id:string; name:string; kind:string; description?:string; state?:string; fields?:string[]; related?:string[] };
const names = new Map(Object.entries({resource:"Ressource",action:"Action",event:"Événement",prompt:"Consigne",openapi:"OpenAPI",mcp:"MCP",manifest:"Manifeste",push:"Connecteur local"}));
const label = (key:string)=>names.get(key) ?? key;
const example = {capabilities:[
  {id:"catalogue",kind:"resource",name:"Catalogue",fields:["reference","libelle","quantite"]},
  {id:"recherche",kind:"action",name:"Rechercher une référence",fields:["reference"],related:["catalogue"]},
  {id:"variation",kind:"event",name:"Quantité modifiée",related:["catalogue"]}
]};
async function request<T>(path="",method="GET",body?:unknown):Promise<T>{
  const res=await fetch("/api/"+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!res.ok) throw Error((await res.json().catch(()=>({}))).error ?? "Opération impossible ("+res.status+")");
  return res.status===204 ? undefined as T : res.json();
}

function ImportForm({source,close,saved}:{source?:Source;close:()=>void;saved:(id:string)=>void}) {
  const [name,setName]=useState(source?.name??"");
  const [text,setText]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function save(){
    setBusy(true);
    try {
      const document=JSON.parse(text);
      const data=await request<{id:string}>(source?"environments/"+source.id:"environments",source?"PUT":"POST",{name,document});
      saved(source?.id??data.id);
    } catch(e) {setError(e instanceof SyntaxError?"JSON invalide. Vérifiez le contenu du document.":String(e));}
    finally {setBusy(false);}
  }
  return <form className="env-form" onSubmit={e=>{e.preventDefault();void save();}}>
    <h2>{source?"Remplacer la description":"Importer un environnement"}</h2>
    <p>Choisissez une description OpenAPI 3 ou un manifeste JSON. Le registre est partagé sur cette instance. N’importez aucun secret ni donnée client.</p>
    <label className="field">Nom de l’environnement<input value={name} onChange={e=>setName(e.target.value)} maxLength={100} required placeholder="Ex. Gestion des stocks" /></label>
    <label className="field">Fichier JSON<input type="file" accept=".json,application/json" onChange={async e=>{
      const file=e.target.files?.[0];
      if(!file)return;
      if(file.size>2_000_000){setError("Fichier trop volumineux (2 Mo maximum).");return;}
      setError("");setText(await file.text());
      if(!name)setName(file.name.replace(/\.json$/i,""));
    }}/></label>
    <label className="field">Description JSON<textarea className="code" rows={10} value={text} onChange={e=>setText(e.target.value)} required placeholder='{"capabilities": […]}'/></label>
    {!text && <button type="button" className="ghost" onClick={()=>{setText(JSON.stringify(example,null,2));if(!name)setName("Exemple · Inventaire");}}>Charger un exemple modifiable</button>}
    {error && <p className="banner error" role="alert">{error}</p>}
    <div className="env-actions">
      <button type="button" onClick={close}>Annuler</button>
      <button className="primary" disabled={busy || !text.trim() || !name.trim()}>{source?"Remplacer les capacités":"Importer"}</button>
    </div>
  </form>;
}

export function Environments({projectId}:{projectId?:string}) {
  const [sources,setSources]=useState<Source[]>();
  const [projects,setProjects]=useState<Project[]>([]);
  const [selected,setSelected]=useState("");
  const [items,setItems]=useState<Item[]>([]);
  const [type,setType]=useState("");
  const [query,setQuery]=useState("");
  const [error,setError]=useState("");
  const [edit,setEdit]=useState<Source|null|undefined>();
  const [refresh,setRefresh]=useState(0);
  const [limit,setLimit]=useState(50);
  const current=sources?.find(s=>s.id===selected)??sources?.find(s=>projectId&&s.projects.includes(projectId))??sources?.[0];
  const project=projects.find(p=>p.id===projectId);
  useEffect(()=>{
    let active=true;
    const load=()=>Promise.all([request<Source[]>("environments"),api.projects()]).then(([rows,p])=>{
      if(active){setSources(rows);setProjects(p);}
    }).catch(e=>{if(active)setError(String(e));});
    void load();
    const timer=setInterval(load,20000);
    return ()=>{active=false;clearInterval(timer);};
  },[refresh]);
  useEffect(()=>{
    setQuery("");setType("");setLimit(50);setItems([]);
    if(!current)return;
    let active=true;
    request<Item[]>("environments/"+current.id).then(values=>{if(active)setItems(values);}).catch(e=>{if(active)setError(String(e));});
    return ()=>{active=false;};
  },[current?.id,current?.revision]);
  function reload(){setError("");setRefresh(v=>v+1);}
  async function toggle(id:string,checked:boolean){
    if(!current)return;
    try{await request("projects/"+id+"/environments/"+current.id,checked?"PUT":"DELETE");reload();}catch(e){setError(String(e));}
  }
  async function remove(){
    if(!current||!confirm("Retirer « "+current.name+" » du registre et de tous ses projets ?"))return;
    try{await request("environments/"+current.id,"DELETE");setSelected("");reload();}catch(e){setError(String(e));}
  }
  const visible=items.filter(i=>(!type||i.kind===type)&&JSON.stringify(i).toLowerCase().includes(query.trim().toLowerCase()));
  const byId=new Map(items.map(item=>[item.id,item]));
  return <main className="env-page">
    <header className="env-top">
      <a className="logo" href="#/" aria-label="Accueil Plateau">P</a>
      <a href={projectId?"#/p/"+projectId:"#/"}>← {project?.name??"Projets"}</a>
      <button className="primary" onClick={()=>setEdit(null)}>+ Importer</button>
    </header>
    <h1>Environnements</h1>
    <p className="muted">Les sources sont partagées sur cette instance. Explorez leurs capacités avant de les associer à vos projets.</p>
    {error && <p className="banner error" role="alert">{error} <button onClick={reload}>Réessayer</button></p>}
    <div className="env-layout">
      <nav className="env-nav" aria-label="Sources">
        <h3>Sources · {sources?.length??"…"}</h3>
        {sources?.map(s=><button key={s.id} aria-pressed={s.id===current?.id && edit===undefined} onClick={()=>{setSelected(s.id);setEdit(undefined);}}>
          <strong>{s.name}</strong><small>{label(s.kind)} · {s.total} {s.error?"· Indisponible":s.managed?"· Synchronisé":"· Import"}</small>
        </button>)}
        <details><summary>Connecter un service</summary>
          <p>Pour une synchronisation automatique, configurez le serveur avec <code>PLATEAU_SOURCES_JSON</code>. Les adresses et jetons restent côté serveur.</p>
          <p>Les sources OpenAPI, MCP et les manifestes distants sont interrogés toutes les cinq minutes.</p>
          <p>Pour un fichier CSV, JSON ou SQLite, le connecteur <code>connectors/local.py</code> génère un manifeste importable.</p>
        </details>
      </nav>
      <section className="env-panel">
        {edit!==undefined ? <ImportForm key={edit?.id??"new"} source={edit??undefined} close={()=>setEdit(undefined)} saved={id=>{setSelected(id);setEdit(undefined);reload();}}/> :
        !sources ? <p>Chargement…</p> : !current ? <>
          <h2>Explorez votre premier environnement</h2>
          <p>Importez un fichier OpenAPI ou un manifeste JSON pour découvrir les ressources, actions et événements disponibles. Vous pouvez commencer sans projet.</p>
          <button className="primary" onClick={()=>setEdit(null)}>Importer une description</button>
        </> : <>
          <div className="env-heading"><h2>{current.name}</h2><span>{label(current.kind)} · v{current.revision}</span></div>
          <p className="muted">{current.managed?"Dernière synchronisation":"Import local"} · {current.syncedAt ? new Date(current.syncedAt).toLocaleString("fr-FR"):"En attente"}</p>
          {current.error && <p className="banner warn">{current.error} Les données affichées peuvent être anciennes.</p>}
          <details className="env-links" open={!!projectId}><summary>Projets associés · {current.projects.length}</summary>
            {!projects.length && <p>Vous pourrez associer cet environnement après la création d’un projet.</p>}
            {projects.map(p=><label key={p.id}><input type="checkbox" disabled={p.role==="reader" || (!current.owned && !current.projects.includes(p.id))} checked={current.projects.includes(p.id)} onChange={e=>toggle(p.id,e.target.checked)}/>{p.name}</label>)}
          </details>
          <div className="env-search">
            <input type="search" value={query} aria-label="Rechercher une capacité" placeholder="Rechercher une capacité ou un champ" onChange={e=>setQuery(e.target.value)}/>
            <select aria-label="Type de capacité" value={type} onChange={e=>setType(e.target.value)}>
              <option value="">Tous les types</option>
              {[...new Set(items.map(i=>i.kind))].map(k=><option key={k} value={k}>{label(k)}</option>)}
            </select>
          </div>
          <p className="muted small">{visible.length} capacité{visible.length===1?"":"s"} · consultation seule</p>
          {visible.slice(0,limit).map(i=><details key={i.id} className="env-item">
            <summary><span>{label(i.kind)}</span> <strong>{i.name}</strong>{i.state && <em>{i.state}</em>}</summary>
            {i.description && <p>{i.description}</p>}
            <p className="muted small">{i.id}</p>
            {!!i.fields?.length && <p>Champs · {i.fields.join(", ")}</p>}
            {!!i.related?.length && <p>Relations · {i.related.map(id=>byId.get(id)?.name??id).join(", ")}</p>}
          </details>)}
          {visible.length>limit && <button onClick={()=>setLimit(n=>n+50)}>Afficher la suite</button>}
          {current.owned && !current.managed && <div className="env-actions"><button onClick={()=>setEdit(current)}>Mettre à jour</button><button className="ghost" onClick={remove}>Retirer du registre</button></div>}
        </>}
      </section>
    </div>
  </main>;
}
