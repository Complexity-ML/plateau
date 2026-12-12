import { useEffect, useState } from "react";
import { api, type AdminUser, type Project, type User } from "./api";

export function Home({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.projects().then(setProjects).catch((e) => setError(String(e)));
  }, []);

  const create = async (n: string, demo?: "support" | "cleanup" | "orders") => {
    if (!n.trim()) return;
    try {
      const p = await api.createProject(n.trim());
      // La démo de nettoyage utilise des cartes bêta : on active la bêta sur ce projet.
      if (demo === "cleanup") await api.patchProject(p.id, { betaBounded: true });
      location.hash = `#/p/${p.id}${demo ? `?demo=${demo}` : ""}`;
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <div className="home">
      <header className="home-head">
        <div className="logo">P</div>
        <div>
          <h1>Plateau</h1>
          <p>Un seul canevas vivant pour l'infra cloud, les workflows et les agents.</p>
        </div>
      </header>

      <Account user={user} onLogout={onLogout} />

      {error && <div className="banner error">Serveur injoignable : {error}</div>}

      <a className="home-card env-shortcut" href="#/environments">
        <span><strong>Environnements</strong><small>Explorer les ressources, actions et événements de vos services.</small></span>
        <span aria-hidden="true">→</span>
      </a>

      <section className="home-card">
        <h2>Nouveau projet</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create(name);
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom du projet" maxLength={120} />
          <button type="submit" className="primary">Créer</button>
        </form>
        <div className="examples">
          <button className="ghost" onClick={() => create("Commandes sur mesure", "orders")}>
            Exemple « Commandes sur mesure » · sans IA
          </button>
          <button className="ghost" onClick={() => create("Tri des tickets de support", "support")}>
            Exemple « Tri des tickets de support »
          </button>
          <button className="ghost" onClick={() => create("Nettoyage des ressources orphelines", "cleanup")}>
            Exemple « Nettoyage des ressources orphelines » <span className="beta-tag">bêta</span>
          </button>
        </div>
      </section>

      <section className="home-card">
        <h2>Projets</h2>
        {projects === null && !error && <p className="muted">Chargement…</p>}
        {projects?.length === 0 && <p className="muted">Aucun projet pour l'instant.</p>}
        <ul className="project-list">
          {projects?.map((p) => (
            <li key={p.id}>
              <span>
                <a href={`#/p/${p.id}`}>{p.name}</a>
                {p.visibility === "demo" && <span className="demo-tag" title="Projet partagé avec tous les comptes">démo</span>}
              </span>
              <span className="muted">{new Date(p.createdAt).toLocaleDateString("fr-FR")}</span>
            </li>
          ))}
        </ul>
      </section>

      {user.isAdmin && <Admin me={user} />}
    </div>
  );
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
                  onClick={() => confirm(`Supprimer le compte ${u.email} ? Ses projets resteront, visibles des admins.`) && act(() => api.adminDeleteUser(u.id))}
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
