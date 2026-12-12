import { useEffect, useState } from "react";
import { ArrowLeftIcon, PlusIcon, ServerIcon, UploadIcon } from "lucide-react";
import { api, type Project, type User } from "./api";
import { AppShell } from "@/components/app-shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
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
  return <Card>
    <form onSubmit={e=>{e.preventDefault();void save();}}>
      <CardHeader>
        <CardTitle>{source?"Remplacer la description":"Importer un environnement"}</CardTitle>
        <CardDescription>Choisissez une description OpenAPI 3 ou un manifeste JSON. Les projets associés verront cette description. Gardez les secrets et les données client hors du fichier.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="env-name">Nom de l’environnement</FieldLabel>
            <Input id="env-name" value={name} onChange={e=>setName(e.target.value)} maxLength={100} required placeholder="Ex. Gestion des stocks" />
          </Field>
          <Field>
            <FieldLabel htmlFor="env-file">Fichier JSON</FieldLabel>
            <Input id="env-file" type="file" accept=".json,application/json" onChange={async e=>{
              const file=e.target.files?.[0];
              if(!file)return;
              if(file.size>2_000_000){setError("Fichier trop volumineux (2 Mo maximum).");return;}
              setError("");setText(await file.text());
              if(!name)setName(file.name.replace(/\.json$/i,""));
            }}/>
          </Field>
          <Field data-invalid={!!error||undefined}>
            <FieldLabel htmlFor="env-json">Description JSON</FieldLabel>
            <Textarea id="env-json" className="min-h-48 font-mono text-xs" value={text} onChange={e=>setText(e.target.value)} required placeholder='{"capabilities": […]}'/>
            {!text && <FieldDescription><Button type="button" variant="link" className="h-auto p-0" onClick={()=>{setText(JSON.stringify(example,null,2));if(!name)setName("Exemple · Inventaire");}}>Charger un exemple modifiable</Button></FieldDescription>}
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
    <Button onClick={()=>setEdit(null)}><PlusIcon/>Importer</Button>
  </>}>
    <p className="max-w-2xl text-sm text-muted-foreground">Retrouvez les services que vos projets peuvent consulter. Un import décrit un service sans le connecter. Pour autoriser un assistant à accéder à Plateau, ouvrez <a className="underline" href="#/connectors">Connecteurs</a>.</p>
    {error && <Alert variant="destructive"><AlertDescription className="flex items-center gap-3">{error}<Button size="sm" variant="outline" onClick={reload}>Réessayer</Button></AlertDescription></Alert>}
    <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
      <Card className="gap-2 py-3">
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
            <CollapsibleTrigger className="font-medium">Connecter un service</CollapsibleTrigger>
            <CollapsibleContent className="grid gap-2 pt-2 text-muted-foreground">
              <p>Pour une synchronisation automatique, configurez le serveur avec <code>PLATEAU_SOURCES_JSON</code>. Les adresses et jetons restent côté serveur.</p>
              <p>Les sources OpenAPI, MCP et les manifestes distants sont interrogés toutes les cinq minutes.</p>
              <p>Pour un fichier CSV, JSON ou SQLite, le connecteur <code>connectors/local.py</code> génère un manifeste importable.</p>
            </CollapsibleContent>
          </Collapsible>
        </CardContent>
      </Card>
      <div className="min-w-0">
        {edit!==undefined ? <ImportForm key={edit?.id??"new"} source={edit??undefined} close={()=>setEdit(undefined)} saved={id=>{setSelected(id);setEdit(undefined);reload();}}/> :
        !sources ? <Skeleton className="h-64"/> : !current ? <Empty className="border border-dashed">
          <EmptyHeader>
            <EmptyMedia variant="icon"><ServerIcon/></EmptyMedia>
            <EmptyTitle>Explorez votre premier environnement</EmptyTitle>
            <EmptyDescription>Importez un fichier OpenAPI ou un manifeste JSON pour découvrir les ressources, actions et événements disponibles. Vous pouvez commencer sans projet.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent><Button onClick={()=>setEdit(null)}><UploadIcon/>Importer une description</Button></EmptyContent>
        </Empty> : <Card>
          <CardHeader>
            <CardTitle>{current.name}</CardTitle>
            <CardDescription>{current.managed?"Dernière synchronisation":"Import local"} · {current.syncedAt ? new Date(current.syncedAt).toLocaleString("fr-FR"):"En attente"}</CardDescription>
            <CardAction><Badge variant="secondary">{label(current.kind)} · v{current.revision}</Badge></CardAction>
          </CardHeader>
          <CardContent className="grid gap-4">
            {current.error && <Alert><AlertDescription>{current.error} Les données affichées peuvent être anciennes.</AlertDescription></Alert>}
            <Collapsible defaultOpen={!!projectId} className="rounded-lg border p-3">
              <CollapsibleTrigger className="text-sm font-medium">Projets associés · {current.projects.length}</CollapsibleTrigger>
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
