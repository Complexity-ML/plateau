import { useEffect, useState } from "react";
import { api, type AdminUser, type Project, type Role, type Team, type User } from "./api";

const labels = { owner: "Propriétaire", admin: "Admin", editor: "Éditeur", reader: "Lecteur" };
const manages = (role: Role) => role === "owner" || role === "admin";
const roles = <><option value="reader">Lecteur</option><option value="editor">Éditeur</option><option value="admin">Admin</option></>;

export function Home({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [data, setData] = useState<{teams:Team[]; projects:Project[]; archived:Project[]}>();
  const [space, setSpace] = useState("personal");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function update(action?: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action?.();
      const [teams, projects, archived] = await Promise.all([api.teams(), api.projects(), api.archived()]);
      setData({ teams, projects, archived });
      setSpace(id => teams.some(t => t.id === id) ? id : "personal");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  }
  useEffect(() => { void update(); }, []);
  const team = data?.teams.find(t => t.id === space);
  const here = (p:Project) => p.visibility !== "demo" && p.teamId === (team?.id ?? null);
  const projects = data?.projects.filter(here);
  const archived = data?.archived.filter(here);
  const demo = data?.projects.find(p => p.visibility === "demo");
  const open = (p:Project) => { location.hash = "#/p/" + p.id; };
  const duplicate = (p:Project) => update(async () => open(await api.copy(p.id)));
  const destinations = data?.teams.filter(t => t.id !== space && manages(t.role)) ?? [];
  const move = (p:Project, destination:string) => {
    const target = destinations.find(t => t.id === destination)?.name ?? "Mes projets";
    if (destination && confirm("Déplacer « " + p.name + " » vers « " + target + " » ? Les accès changent et les environnements seront détachés.")) {
      void update(async () => { await api.patchProject(p.id,{destination}); setSpace(destination); });
    }
  };

  return <div className="home">
    <header className="home-head"><div className="logo">P</div><h1>Plateau</h1></header>
    <Account user={user} onLogout={onLogout} />
    {error && <div role="alert" className="banner error">{error}</div>}
    <a className="home-card env-shortcut" href="#/environments">
      <span><strong>Environnements</strong><small>Mes services et ceux partagés via les projets.</small></span><span>→</span>
    </a>
    <fieldset className="spaces" disabled={busy}>
      <nav className="actions">
        <select aria-label="Espace de travail" value={space} onChange={e => setSpace(e.target.value)}>
          <option value="personal">Mes projets privés</option>
          {data?.teams.map(t => <option key={t.id} value={t.id}>Équipe · {t.name} · {labels[t.role]}</option>)}
        </select>
        <button onClick={() => {
          const name = prompt("Nom de l’équipe")?.trim();
          if (name) void update(async () => setSpace((await api.createTeam(name)).id));
        }}>+ Créer une équipe</button>
      </nav>
      {team && <details className="home-card" key={team.id}>
        <summary>Membres de {team.name} ({team.members.length})</summary>
        <ul className="project-list">{team.members.map(m => <li key={m.email}>
          <span>{m.email}</span>
          {manages(team.role) && m.role !== "owner" && m.email !== user.email ?
            <div className="actions">
              <select aria-label={"Rôle de " + m.email} value={m.role} onChange={e => {
                const role = e.target.value as Role;
                void update(() => api.member(team.id,m.email,role));
              }}>{roles}</select>
              <button onClick={() => confirm("Retirer " + m.email + " de cette équipe ?") && update(() => api.member(team.id,m.email,null))}>Retirer</button>
            </div> : labels[m.role]}
        </li>)}</ul>
        {manages(team.role) && <form onSubmit={e => {
          e.preventDefault();
          const form = e.currentTarget;
          const values = new FormData(form);
          void update(async () => {
            await api.member(team.id,String(values.get("email")),values.get("role") as Role);
            form.reset();
          });
        }}>
          <input required type="email" placeholder="Email d’un compte existant" name="email"/>
          <select aria-label="Rôle" name="role">{roles}</select><button>Ajouter</button>
        </form>}
      </details>}
      <section className="home-card">
        <h2>{team ? "Projets partagés · " + team.name : "Mes projets privés"}</h2>
        {data && team?.role !== "reader" && <form key={space} onSubmit={e => {
          e.preventDefault();
          const name = String(new FormData(e.currentTarget).get("name")).trim();
          if (name) void update(async () => open(await api.createProject(name,team?.id)));
        }}>
          <input required name="name" placeholder="Nom du projet" maxLength={120} />
          <button className="primary">Créer</button>
        </form>}
        {!data && !error && <p>Chargement…</p>}
        {projects?.length === 0 && <p className="muted">Aucun projet dans cet espace.</p>}
        <ul className="project-list">{projects?.map(p => <li key={p.id}>
          <a href={"#/p/"+p.id}>{p.name}</a>
          <div className="actions">
            {p.role !== "reader" && <button onClick={() => {
              const name = prompt("Nom du projet",p.name)?.trim();
              if (name) void update(() => api.patchProject(p.id,{name}));
            }}>Renommer</button>}
            <button onClick={() => duplicate(p)}>Copie privée</button>
            {manages(p.role) && <>
              {(team || destinations.length > 0) && <select aria-label="Déplacer" value="" onChange={e => move(p,e.target.value)}>
                <option value="">Déplacer vers…</option>
                {team && <option value="personal">Mes projets privés</option>}
                {destinations.map(t => <option key={t.id} value={t.id}>Équipe · {t.name}</option>)}
              </select>}
              <button onClick={() => update(() => api.archive(p.id))}>Archiver</button>
              <button className="danger" onClick={() => confirm("Supprimer définitivement « " + p.name + " » et ses exécutions ?") && update(() => api.remove(p.id))}>Supprimer</button>
            </>}
          </div>
        </li>)}</ul>
        {!!archived?.length && <details><summary>Archives ({archived.length})</summary>
          <ul className="project-list">{archived.map(p => <li key={p.id}>{p.name}<button onClick={() => update(() => api.restore(p.id))}>Restaurer</button></li>)}</ul>
        </details>}
      </section>
      {demo && <section className="home-card actions">
        <span className="demo-tag">Démo · lecture seule</span>
        <a href={"#/p/"+demo.id}>{demo.name}</a>
        <button onClick={() => duplicate(demo)}>Copier dans mes projets</button>
      </section>}
    </fieldset>
    {user.isAdmin && <Admin me={user} />}
  </div>;
}

function Account({ user, onLogout }: { user: User; onLogout: () => void }) {
  const changePassword = async () => {
    const current = prompt("Mot de passe actuel (laisser vide pour un compte Google ou GitHub sans mot de passe)") ?? null;
    if (current === null) return;
    const next = prompt("Nouveau mot de passe (8 caractères minimum)");
    if (!next) return;
    try {
      await api.changePassword(current, next);
      alert("Mot de passe changé.");
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <div className="account-bar">
      <span className="muted">
        {user.email}
        {user.isAdmin && " · admin"}
      </span>
      <button className="ghost" onClick={changePassword}>Mot de passe</button>
      <button
        onClick={async () => {
          await api.logout().catch(() => undefined);
          onLogout();
        }}
      >
        Déconnexion
      </button>
    </div>
  );
}

/** Administration : tous les comptes de l'instance. */
function Admin({ me }: { me: User }) {
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.adminUsers().then(setUsers).catch((e) => setError(String(e)));
  useEffect(() => {
    load();
  }, []);
  const act = async (f: () => Promise<void>) => {
    try {
      await f();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="home-card">
      <h2>Administration · comptes</h2>
      {error && <div className="banner error">{error}</div>}
      {users === null && !error && <p className="muted">Chargement…</p>}
      <ul className="project-list user-list">
        {users?.map((u) => (
          <li key={u.id}>
            <span>
              <strong>{u.email}</strong>
              {u.isAdmin && <span className="demo-tag">admin</span>}
              <br />
              <span className="muted small">
                {[u.password && "mot de passe", u.google && "Google", u.github && "GitHub"].filter(Boolean).join(", ") || "aucun accès"}
                {" · "}
                {u.projects} projet{u.projects > 1 ? "s" : ""} · inscrit le {new Date(u.createdAt).toLocaleDateString("fr-FR")}
              </span>
            </span>
            {u.id !== me.id && (
              <span className="actions">
                <button className="ghost" onClick={() => act(() => api.adminPatchUser(u.id, { isAdmin: !u.isAdmin }))}>
                  {u.isAdmin ? "Retirer admin" : "Rendre admin"}
                </button>
                <button
                  className="ghost"
                  onClick={() => confirm(`Supprimer le compte ${u.email} ? Ses projets privés deviendront inaccessibles et ses imports seront supprimés.`) && act(() => api.adminDeleteUser(u.id))}
                >
                  Supprimer
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
