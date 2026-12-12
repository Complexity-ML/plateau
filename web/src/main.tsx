import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { api, type Me } from "./api";
import { Environments } from "./Environments";
import { Login } from "./Login";
import { Home } from "./Home";
import { Editor } from "./Editor";

function useHashRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const h = () => setHash(location.hash);
    addEventListener("hashchange", h);
    return () => removeEventListener("hashchange", h);
  }, []);
  return hash;
}

function App() {
  const hash = useHashRoute();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = () =>
    api
      .me()
      .then((m) => {
        setMe(m);
        setError(null);
        // Retire ?auth_error=… de l'adresse une fois connecté.
        if (m.user && location.search) history.replaceState(null, "", location.pathname + location.hash);
      })
      .catch((e) => setError(String(e)));
  useEffect(() => {
    refresh();
    const out = () => refresh();
    addEventListener("plateau:logout", out);
    return () => removeEventListener("plateau:logout", out);
  }, []);
  if (error) return <div className="home"><div className="banner error">Serveur injoignable : {error}</div></div>;
  if (!me) return null;
  if (!me.user) return <Login me={me} onDone={refresh} />;
  const env = hash.match(/^#\/environments(?:\/([0-9a-f-]{36}))?$/);
  if (env) return <Environments projectId={env[1]} />;
  const m = hash.match(/^#\/p\/([0-9a-f-]{36})/);
  return m ? <Editor key={m[1]} projectId={m[1]} /> : <Home user={me.user} onLogout={refresh} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
