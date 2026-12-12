import { useState } from "react";
import { api, type Me } from "./api";

/** Écran de connexion : email + mot de passe, Google, GitHub. */
export function Login({ me, onDone }: { me: Me; onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(() => new URLSearchParams(location.search).get("auth_error"));

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === "login") await api.login(email, password);
      else await api.signup(email, password, invite || undefined);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const { google, github } = me.providers;
  return (
    <div className="home login">
      <header className="home-head">
        <div className="logo">P</div>
        <div>
          <h1>Plateau</h1>
          <p>Un seul canevas vivant pour l'infra cloud, les workflows et les agents.</p>
        </div>
      </header>
      <section className="home-card">
        <h2>{mode === "login" ? "Connexion" : "Créer un compte"}</h2>
        {error && <div className="banner error">{error}</div>}
        {(google || github) && (
          <div className="login-providers">
            {google && (
              <a className="login-provider" href="/auth/google">
                Continuer avec Google
              </a>
            )}
            {github && (
              <a className="login-provider" href="/auth/github">
                Continuer avec GitHub
              </a>
            )}
            <p className="muted small">ou avec votre email</p>
          </div>
        )}
        <form
          className="login-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label>
            Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>
            Mot de passe
            <input
              type="password"
              required
              minLength={8}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {mode === "signup" && me.inviteRequired && (
            <label>
              Code d'invitation
              <input required autoComplete="off" value={invite} onChange={(e) => setInvite(e.target.value)} />
            </label>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {mode === "login" ? "Se connecter" : "Créer mon compte"}
          </button>
        </form>
        <button className="ghost" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
          {mode === "login" ? "Pas encore de compte ? Créer un compte" : "J'ai déjà un compte"}
        </button>
      </section>
    </div>
  );
}
