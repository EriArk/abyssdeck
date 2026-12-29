import { type FormEvent, useEffect, useState } from "react";
import { api, messageOf } from "./api";
import { Icon } from "./icons";
import type { Session } from "./types";

const readLink = () => {
  const hash = new URLSearchParams(location.hash.slice(1));
  return {
    token: hash.get("recover") ?? hash.get("join") ?? hash.get("setup"),
    recovery: hash.has("recover"),
    joining: hash.has("join"),
  };
};
export function Login({
  requiresSetup,
  team = false,
  onLogin,
}: {
  requiresSetup: boolean;
  team?: boolean;
  onLogin: (session: Session) => void;
}) {
  const [reveal, setReveal] = useState(false);
  useEffect(() => {
    const conceal = () => setReveal(false);
    document.addEventListener("visibilitychange", conceal);
    window.addEventListener("pagehide", conceal);
    window.addEventListener("hashchange", conceal);
    return () => {
      document.removeEventListener("visibilitychange", conceal);
      window.removeEventListener("pagehide", conceal);
      window.removeEventListener("hashchange", conceal);
    };
  }, []);
  const [password, setPassword] = useState(""),
    [confirmation, setConfirmation] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [login, setLogin] = useState(""),
    [name, setName] = useState("");
  const [link, setLink] = useState(readLink);
  const { token, recovery, joining } = link,
    settingPassword = requiresSetup || recovery || joining;
  useEffect(() => {
    const update = () => setLink(readLink());
    window.addEventListener("hashchange", update);
    // A same-document invitation may arrive between render and subscription,
    // especially immediately after logout in WebKit.
    update();
    return () => window.removeEventListener("hashchange", update);
  }, []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setReveal(false);
    setError("");
    if (settingPassword && password !== confirmation) {
      setError("Пароли не совпадают");
      return;
    }
    setBusy(true);
    try {
      const session = await api<Session>(
        recovery
          ? "/auth/recover"
          : joining
            ? "/auth/join"
            : requiresSetup
              ? "/auth/setup"
              : "/auth/login",
        {
          method: "POST",
          body: joining
            ? { token, password, login, name }
            : settingPassword
              ? { token, password }
              : team
                ? { login, password }
                : { password },
        },
      );
      setPassword("");
      setConfirmation("");
      const notification = new URLSearchParams(location.hash.slice(1)).get("notification") || "";
      history.replaceState(
        null,
        "",
        location.pathname +
          (/^[a-f0-9]{32}$/.test(notification)
            ? "#notification=" + notification
            : location.hash === "#setup" && session.team && !session.originalOwner
              ? "#setup"
              : ""),
      );
      onLogin(session);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-card">
        <div className="login-brand">
          <img src="/icon.svg" alt="" width="42" height="42" />
          <span>AbyssDeck</span>
        </div>
        <h1>
          {joining
            ? "Создать аккаунт"
            : recovery
              ? "Новый пароль"
              : requiresSetup
                ? "Первый вход"
                : "Вход"}
        </h1>
        {settingPassword && token && (
          <p className="muted">Придумай пароль для входа с любого устройства.</p>
        )}
        {settingPassword && !token ? (
          <div className="notice">
            {recovery
              ? "Открой действующую ссылку восстановления."
              : "Открой личную ссылку первого входа, чтобы задать пароль."}
          </div>
        ) : (
          <form onSubmit={submit}>
            {team && !recovery && (
              <>
                <label htmlFor="account-login">Логин</label>
                <input
                  id="account-login"
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  minLength={3}
                  maxLength={40}
                  pattern="[a-zA-Z0-9][a-zA-Z0-9_.-]*"
                />
              </>
            )}
            {joining && (
              <>
                <label htmlFor="account-name">Твоё имя</label>
                <input
                  id="account-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  autoComplete="name"
                  required
                  maxLength={80}
                />
              </>
            )}
            <label htmlFor="password">{settingPassword ? "Придумай пароль" : "Пароль"}</label>
            <div className="login-password">
              <input
                id="password"
                type={reveal ? "text" : "password"}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="none"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={settingPassword ? "new-password" : "current-password"}
                required
                minLength={settingPassword ? 12 : 1}
                maxLength={1024}
                placeholder={settingPassword ? "Не менее 12 символов" : undefined}
              />
              <button
                className="icon-button"
                type="button"
                aria-label={reveal ? "Скрыть пароль" : "Показать пароль"}
                aria-controls="password"
                onClick={() => setReveal((v) => !v)}
              >
                <Icon name={reveal ? "hide" : "eye"} size={19} />
              </button>
            </div>
            {settingPassword && (
              <>
                <label htmlFor="confirm-password">Повтори пароль</label>
                <input
                  id="confirm-password"
                  type="password"
                  value={confirmation}
                  onChange={(e) => setConfirmation(e.target.value)}
                  autoComplete="new-password"
                  required
                  minLength={12}
                  maxLength={1024}
                />
              </>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="primary login-submit" disabled={busy}>
              {busy ? "Подключаемся…" : settingPassword ? "Сохранить и войти" : "Войти"}
              <Icon name="chevron" />
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
