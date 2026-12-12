import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@xyflow/react/dist/style.css";
import "./styles.css";
import { Environments } from "./Environments";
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
  const env = hash.match(/^#\/environments(?:\/([0-9a-f-]{36}))?$/);
  if (env) return <Environments projectId={env[1]} />;
  const m = hash.match(/^#\/p\/([0-9a-f-]{36})/);
  return m ? <Editor key={m[1]} projectId={m[1]} /> : <Home />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
