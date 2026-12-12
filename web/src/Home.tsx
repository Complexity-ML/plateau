import { useEffect, useState } from "react";
import { api, type Project } from "./api";

export function Home() {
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
              <a href={`#/p/${p.id}`}>{p.name}</a>
              <span className="muted">{new Date(p.createdAt).toLocaleDateString("fr-FR")}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
