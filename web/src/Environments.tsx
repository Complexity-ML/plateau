import { useEffect, useState } from "react";
import { ArrowLeftIcon, PlusIcon, ServerIcon, UploadIcon, FileSpreadsheetIcon, BracesIcon } from "lucide-react";
import { api, type Project, type User } from "./api";
import { AppShell } from "@/components/app-shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

type Source = {
  id:string; name:string; kind:string; owned:boolean; managed:boolean; total:number;
  syncedAt:string|null; revision:number; error:string|null; projects:string[];
};
type Item = { id:string; name:string; kind:string; description?:string; state?:string; fields?:string[]; related?:string[] };
const names = new Map(Object.entries({resource:"Ressource",action:"Action",event:"Événement",prompt:"Consigne",openapi:"OpenAPI",mcp:"MCP",manifest:"Manifeste",push:"Connecteur local"}));
const label = (key:string)=>names.get(key) ?? key;
function localFields(fileName:string,text:string){
  let fields:string[];
  if(fileName.toLowerCase().endsWith(".csv")){
    const header=text.split(/\r?\n/,1)[0].replace(/^\uFEFF/,"");
    const separator=[",",";","\t"].sort((a,b)=>header.split(b).length-header.split(a).length)[0];
    fields=[]; let value="",quoted=false;
    for(let i=0;i<header.length;i++){
      const c=header[i];
      if(c==='"' && quoted && header[i+1]==='"'){value+='"';i++;}
      else if(c==='"')quoted=!quoted;
      else if(c===separator&&!quoted){fields.push(value.trim());value="";}
      else value+=c;
    }
    if(quoted)throw Error("En-tête CSV incomplet");
    fields.push(value.trim());
  }else{
    const parsed=JSON.parse(text);
    const rows=Array.isArray(parsed)?parsed:[parsed];
    if(rows.some(r=>!r||typeof r!=="object"||Array.isArray(r)))throw Error("Objet JSON ou liste d’objets attendue");
    fields=[...new Set(rows.flatMap(r=>Object.keys(r)))];
  }
  if(!fields.length||fields.some(k=>!k))throw Error("Aucun champ exploitable");
  return JSON.stringify({capabilities:[{id:fileName,kind:"resource",name:fileName.replace(/\.[^.]+$/,""),fields}]},null,2);
}
async function request<T>(path="",method="GET",body?:unknown):Promise<T>{
  const res=await fetch("/api/"+path,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!res.ok) throw Error((await res.json().catch(()=>({}))).error ?? "Opération impossible ("+res.status+")");
  return res.status===204 ? undefined as T : res.json();
}

function ImportForm({source,close,saved,local}:{local:boolean;source?:Source;close:()=>void;saved:(id:string)=>void}) {
  const [name,setName]=useState(source?.name??"");
  const [text,setText]=useState("");
  const [url,setUrl]=useState("");
  async function loadUrl(){
    setBusy(true);setError("");
    try{
      const address=new URL(url);
      if(address.protocol!=="https:"||address.password||address.username||address.search)throw Error("URL HTTPS sans identifiants ni paramètres requise");
      const res=await fetch(address,{credentials:"omit",redirect:"error",referrerPolicy:"no-referrer"});
      if(!res.ok)throw Error("Lecture impossible");
      const raw=await res.text();
      if(raw.length>2000000||!JSON.parse(raw).openapi)throw Error("Document OpenAPI 3 JSON attendu, 2 Mo maximum");
      setText(raw);if(!name)setName(address.hostname);
    }catch{setError("Lecture impossible. Utilisez un fichier OpenAPI JSON si ce service refuse l’accès depuis le navigateur.");}
    finally{setBusy(false)}
  }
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
  return <Card>
    <form onSubmit={e=>{e.preventDefault();void save();}}>
      <CardHeader>
        <CardTitle>{source?"Remplacer la description":local?"Décrire un fichier local":"Découvrir une API"}</CardTitle>
        <CardDescription>{local?"Seuls les noms des champs seront importés. Les lignes restent sur votre appareil.":"Import ponctuel OpenAPI 3 ou manifeste JSON. Les projets associés verront les capacités. N’incluez aucun secret."}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="env-name">Nom de l’environnement</FieldLabel>
            <Input id="env-name" value={name} onChange={e=>setName(e.target.value)} maxLength={100} required placeholder="Ex. Gestion des stocks" />
          </Field>
          <Field>
            {!local && <>
              <FieldLabel htmlFor="env-url">Adresse publique du document OpenAPI</FieldLabel>
              <div className="flex flex-wrap gap-2"><Input id="env-url" className="min-w-40 flex-1" value={url} placeholder="https://…" onChange={e=>setUrl(e.target.value)}/>
                <Button type="button" disabled={busy||!url} onClick={loadUrl} variant="outline">Lire les capacités</Button></div>
            </>}
            <FieldLabel htmlFor="env-file">{local?"Fichier CSV ou JSON":"Ou choisir un fichier JSON"}</FieldLabel>
            <Input id="env-file" type="file" accept={local?".csv,.json":".json,application/json"} onChange={async e=>{
              const file=e.target.files?.[0];
              if(!file)return;
              if(file.size>2_000_000){setError("Fichier trop volumineux (2 Mo maximum).");return;}
              setError("");setText("");
              try{const raw=await file.text();setText(local?localFields(file.name,raw):raw);}
              catch{setError("Fichier illisible. Vérifiez le format des champs.");return;}
              if(!name)setName(file.name.replace(/\.(csv|json)$/i,""));
            }}/>
          </Field>
          <Field data-invalid={!!error||undefined}>
            <FieldLabel htmlFor="env-json">Description JSON</FieldLabel>
            <Textarea id="env-json" className="min-h-48 font-mono text-xs" value={text} onChange={e=>setText(e.target.value)} required placeholder='{"capabilities": […]}'/>
            <FieldDescription>Vérifiez les champs avant de les associer à un projet.</FieldDescription>
            {error && <FieldError>{error}</FieldError>}
          </Field>
        </FieldGroup>
      </CardContent>
      <CardFooter className="mt-6 justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>Annuler</Button>
        <Button disabled={busy || !text.trim() || !name.trim()}><UploadIcon/>{source?"Remplacer les capacités":"Importer"}</Button>
      </CardFooter>
    </form>
  </Card>;
}

const ALL="__all__";

export function Environments({user,projectId,onLogout}:{user:User;projectId?:string;onLogout:()=>void}) {
  const [local,setLocal]=useState(false);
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
  return <AppShell user={user} section="environments" title="Environnements" onLogout={onLogout} actions={<>
    {projectId && <Button variant="ghost" asChild><a href={"#/p/"+projectId}><ArrowLeftIcon/>{project?.name??"Retour au projet"}</a></Button>}
    {!!sources?.length && <><Button variant="outline" onClick={()=>{setLocal(true);setEdit(null)}}>Fichier local</Button><Button onClick={()=>{setLocal(false);setEdit(null)}}><PlusIcon/> API</Button></>}
  </>}>
    <p className="max-w-2xl text-sm text-muted-foreground">Retrouvez les services que vos projets peuvent consulter. Un import décrit un service sans le connecter. Pour autoriser un assistant à accéder à Plateau, ouvrez <a className="underline" href="#/connectors">Connecteurs</a>.</p>
    {error && <Alert variant="destructive"><AlertDescription className="flex items-center gap-3">{error}<Button size="sm" variant="outline" onClick={reload}>Réessayer</Button></AlertDescription></Alert>}
    <div className={cn("grid items-start gap-6",!!sources?.length && "lg:grid-cols-[260px_minmax(0,1fr)]")}>
      {!!sources?.length && <Card className="gap-2 py-3">
        <CardHeader className="px-3"><CardDescription>Sources · {sources?.length??"…"}</CardDescription></CardHeader>
        <CardContent className="grid gap-1 px-2">
          {!sources && <Skeleton className="h-16"/>}
          {sources?.map(s=>{
            const on=s.id===current?.id && edit===undefined;
            return <button key={s.id} aria-pressed={on} onClick={()=>{setSelected(s.id);setEdit(undefined);}}
              className={cn("grid gap-0.5 rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-accent",on&&"bg-accent")}>
              <span className="font-medium">{s.name}</span>
              <span className="text-xs text-muted-foreground">{label(s.kind)} · {s.total} {s.error?"· Indisponible":s.managed?"· Synchronisé":"· Import"}</span>
            </button>;
          })}
          <Collapsible className="mt-2 border-t px-2 pt-3 text-sm">
            <CollapsibleTrigger className="font-medium">Sources synchronisées</CollapsibleTrigger>
            <CollapsibleContent className="grid gap-2 pt-2 text-muted-foreground">
              <p>Pour une synchronisation automatique, configurez le serveur avec <code>PLATEAU_SOURCES_JSON</code>. Les adresses et jetons restent côté serveur.</p>
              <p>Les sources OpenAPI, MCP et les manifestes distants sont interrogés toutes les cinq minutes.</p>
              <p>Pour un fichier CSV, JSON ou SQLite, le connecteur <code>connectors/local.py</code> génère un manifeste importable.</p>
            </CollapsibleContent>
          </Collapsible>
        </CardContent>
      </Card>}
      <div className="min-w-0">
        {edit!==undefined ? <ImportForm local={local&&!edit} key={edit?.id??(local?"file":"api")} source={edit??undefined} close={()=>setEdit(undefined)} saved={id=>{setSelected(id);setEdit(undefined);reload();}}/> :
        !sources ? <Skeleton className="h-64"/> : !current ? <div className="grid gap-4 lg:grid-cols-3">
          <Card><CardHeader><BracesIcon/><CardTitle>API existante</CardTitle><CardDescription>Lisez un document OpenAPI par URL ou fichier pour retrouver ses événements, opérations et schémas.</CardDescription></CardHeader>
          <CardFooter className="mt-auto"><Button onClick={()=>{setLocal(false);setEdit(null)}}>Découvrir une API</Button></CardFooter></Card>
          <Card><CardHeader><FileSpreadsheetIcon/><CardTitle>Données locales</CardTitle><CardDescription>Utilisez les champs d’un fichier CSV ou JSON pour transformer les données reçues dans le plateau.</CardDescription></CardHeader>
          <CardFooter className="mt-auto"><Button variant="outline" onClick={()=>{setLocal(true);setEdit(null)}}>Choisir un fichier</Button></CardFooter></Card>
          <Card><CardHeader><ServerIcon/><CardTitle>Services synchronisés</CardTitle><CardDescription>Les serveurs MCP et API configurés sur le serveur apparaissent ici. Seules les lectures explicitement autorisées peuvent être exécutées.</CardDescription></CardHeader>
          <CardFooter className="mt-auto"><Badge variant="outline">Aucune source synchronisée accessible</Badge></CardFooter></Card>
        </div> : <Card>
          <CardHeader>
            <CardTitle>{current.name}</CardTitle>
            <CardDescription>{current.managed?"Dernière synchronisation":"Import local"} · {current.syncedAt ? new Date(current.syncedAt).toLocaleString("fr-FR"):"En attente"}</CardDescription>
            <CardAction><Badge variant="secondary">{label(current.kind)} · v{current.revision}</Badge></CardAction>
          </CardHeader>
          <CardContent className="grid gap-4">
            {current.error && <Alert><AlertDescription>{current.error} Les données affichées peuvent être anciennes.</AlertDescription></Alert>}
            <Collapsible defaultOpen={!!projectId||!current.projects.length} className="rounded-lg border p-3">
              <CollapsibleTrigger className="text-sm font-medium">Utiliser sur un plateau · {current.projects.length}</CollapsibleTrigger>
              <CollapsibleContent className="grid gap-2 pt-3">
                {!projects.length && <p className="text-sm text-muted-foreground">Vous pourrez associer cet environnement après la création d’un projet.</p>}
                {projects.map(p=><Label key={p.id} className="font-normal">
                  <Checkbox disabled={p.role==="reader" || (!current.owned && !current.projects.includes(p.id))} checked={current.projects.includes(p.id)} onCheckedChange={v=>toggle(p.id,v===true)}/>{p.name}
                </Label>)}
              </CollapsibleContent>
            </Collapsible>
            <div className="flex flex-wrap gap-2">
              <Input type="search" className="min-w-48 flex-1" value={query} aria-label="Rechercher une capacité" placeholder="Rechercher une capacité ou un champ" onChange={e=>setQuery(e.target.value)}/>
              <Select value={type||ALL} onValueChange={v=>setType(v===ALL?"":v)}>
                <SelectTrigger className="w-44" aria-label="Type de capacité"><SelectValue/></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>Tous les types</SelectItem>
                  {[...new Set(items.map(i=>i.kind))].map(k=><SelectItem key={k} value={k}>{label(k)}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <p className="text-xs text-muted-foreground">{visible.length} capacité{visible.length===1?"":"s"} · consultation seule</p>
            <div className="divide-y rounded-lg border">
              {visible.slice(0,limit).map(i=><Collapsible key={i.id} className="px-3 py-2 text-sm">
                <CollapsibleTrigger className="flex w-full items-center gap-3 text-left">
                  <Badge variant="outline" className="w-24 justify-center">{label(i.kind)}</Badge>
                  <span className="font-medium">{i.name}</span>
                  {i.state && <span className="text-blue-600 dark:text-blue-400">{i.state}</span>}
                </CollapsibleTrigger>
                <CollapsibleContent className="grid gap-1 pt-2 pl-27 text-muted-foreground">
                  {i.description && <p>{i.description}</p>}
                  <p className="text-xs">{i.id}</p>
                  {!!i.fields?.length && <p>Champs · {i.fields.join(", ")}</p>}
                  {!!i.related?.length && <p>Relations · {i.related.map(id=>byId.get(id)?.name??id).join(", ")}</p>}
                </CollapsibleContent>
              </Collapsible>)}
            </div>
            {visible.length>limit && <Button variant="outline" onClick={()=>setLimit(n=>n+50)}>Afficher la suite</Button>}
          </CardContent>
          {current.owned && !current.managed && <CardFooter className="gap-2">
            <Button variant="outline" onClick={()=>setEdit(current)}>Mettre à jour</Button>
            <Button variant="ghost" className="text-destructive" onClick={remove}>Retirer du registre</Button>
          </CardFooter>}
        </Card>}
      </div>
    </div>
  </AppShell>;
}
