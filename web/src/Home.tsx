import { useEffect, useState } from "react";
import { api, type Project } from "./api";

export function Home() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.projects().then(setProjects).catch((e) => setError(String(e)));
  }, []);

  const create = async (n: string, demo = false) => {
    if (!n.trim()) return;
    const p = await api.createProject(n.trim());
    location.hash = `#/p/${p.id}${demo ? "?demo" : ""}`;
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
        <button className="ghost" onClick={() => create("Tri des tickets de support", true)}>
          Ou partir de l'exemple « Tri des tickets de support »
        </button>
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
