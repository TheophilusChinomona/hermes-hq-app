// Adapted from HQ Bot’s dashboard plugin SDK host (v1, SDK 1.1).
// Only the isolated plugin renderer loads this bundle. The main process
// serves assets and mediates same-origin API requests for this one page.
import * as React from "react";
import * as ReactDOMClient from "react-dom/client";
import * as ReactDOM from "react-dom";

const { useState, useEffect, useCallback, useMemo, useRef, useContext, createContext } = React;
const page = window.__HQ_PAGE__ || { name: "", label: "", profile: "" };

const say = (key, value = "") => ((page.words || {})[key] || key).replace("%@", () => value);
const control = (action, body = {}) => fetch("/__hq/" + action, { method: "POST", body: JSON.stringify(body) });

// The page's alert, confirm and prompt wait for an answer, as a browser's do. The app draws them.
function question(kind, message, value) {
  const request = new XMLHttpRequest();
  try {
    request.open("POST", "/__hq/dialog", false);
    request.send(JSON.stringify({ kind, message: message === undefined ? "" : String(message), value: value === undefined ? "" : String(value) }));
    return JSON.parse(request.responseText).value;
  } catch { return kind === "confirm" ? false : null; }
}
window.alert = (message) => { question("alert", message); };
window.confirm = (message) => question("confirm", message) === true;
window.prompt = (message, value) => question("prompt", message, value);

// A web or mail link opens outside, once the app has shown where it goes.
document.addEventListener("click", (event) => {
  const link = event.defaultPrevented || event.button > 1 ? null : event.target.closest?.("a[href]");
  if (!link || !["https:", "http:", "mailto:"].includes(link.protocol)) return;
  event.preventDefault();
  void control("link", { url: link.href });
});

// MARK: - The app's own bar and messages around the page

let phase = { kind: "loading" };
let troubleWords = "";
const watchers = new Set();
const redraw = () => watchers.forEach((fn) => fn());
function show(next) {
  if (phase.kind === "restart" && next.kind !== "loading") return;
  phase = next;
  const root = document.getElementById("root");
  if (root) root.hidden = next.kind !== "ready";
  redraw();
}
function tell({ state, message }) {
  if (state === "ready") { if (phase.kind === "loading") show({ kind: "ready" }); }
  else if (state === "crashed") show({ kind: "failed", title: say("%@ Stopped", page.label), words: say("Its page hit an error: %@", message) });
  else if (phase.kind !== "loading") return;
  else if (state === "slow") show({ kind: "failed", title: say("%@ Didn’t Start", page.label), words: say("Its page took too long to load. Try again.") });
  else if (state === "unregistered") show({ kind: "failed", title: say("%@ Didn’t Start", page.label),
    words: say("Its page loaded but never showed itself. It may need a newer version of HQ, or of the plugin.") });
  else if (state === "no-files") show({ kind: "failed", restart: true, title: say("Couldn’t Open %@", page.label),
    words: say("Hermes didn’t send this page’s files. Check that the plugin is on for %@ in Plugins. If it was just installed, Hermes may need a restart first.", page.bot) });
  else if (state === "no-answer") show({ kind: "failed", title: say("Couldn’t Open %@", page.label), words: say("Hermes didn’t answer.") });
  else show({ kind: "failed", title: say("%@ Didn’t Start", page.label), words: say("Its page hit an error while loading: %@", message) });
}
setTimeout(() => tell({ state: "slow" }), 20000);

function useChrome() {
  const [, tick] = useState(0);
  useEffect(() => {
    const fn = () => tick((n) => n + 1);
    watchers.add(fn);
    return () => watchers.delete(fn);
  }, []);
}
function Bar() {
  useChrome();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const bots = page.bots || [];
  const show = async (profile) => {
    wait(true);
    fail("");
    const response = await control("bot", { profile }).catch(() => undefined);
    if (response && response.ok) return;
    wait(false);
    fail(response ? (await response.json().catch(() => ({}))).detail || say("Try again.") : say("Try again."));
  };
  return (
    <>
      <div className="hq-bar">
        <strong>{page.label}</strong>
        {bots.length > 1 ? (
          <div className="hq-select">
            <select aria-label={say("Show For")} value={page.profile} disabled={busy} onChange={(e) => void show(e.target.value)}>
              {bots.map((bot) => <option key={bot.profile} value={bot.profile}>{bot.name}</option>)}
            </select>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>
          </div>
        ) : <span>{page.bot}</span>}
        {page.readOnly ? <span>{say("Read-only")}</span> : null}
        <button type="button" className="hq-bar-reload" aria-label={say("Reload")} title={say("Reload")} onClick={() => void control("reload")}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-.7 4.5M20 4.5V11h-6.5" /></svg>
        </button>
      </div>
      {error ? <p className="hq-bar-error" role="alert">{error}</p> : null}
    </>
  );
}
function Status() {
  useChrome();
  const [asking, ask] = useState("");
  if (phase.kind === "ready") return troubleWords ? (
    <div className="hq-trouble" role="alert">
      <span>{troubleWords}</span>
      <Button outlined size="sm" onClick={() => void control("reload")}>{say("Try Again")}</Button>
    </div>
  ) : null;
  if (phase.kind === "loading") return <p className="hq-state">{say("Opening %@…", page.label)}</p>;
  const restart = phase.kind === "restart";
  return (
    <div className="hq-state" role="alert">
      <h2>{restart ? say("Restart Hermes to Finish") : phase.title}</h2>
      <p>{restart ? say("%@ is installed, but Hermes loads a plugin’s web routes only when its web server starts. Restart Hermes once and this page will work.", page.label) : phase.words}</p>
      <div>
        {(restart || phase.restart) && page.canAsk ? (
          <Button disabled={asking === "…"} onClick={async () => {
            ask("…");
            const response = await control("restart").catch(() => undefined);
            ask(response && response.ok ? "" : say("HQ couldn’t open the request. Try again."));
          }}>{say("Ask Hermes to Restart")}</Button>
        ) : null}
        <Button outlined onClick={() => void control("reload")}>{say("Try Again")}</Button>
      </div>
      {asking && asking !== "…" ? <p>{asking}</p> : null}
    </div>
  );
}

export async function authedFetch(path, init) {
  const url = new URL(path, document.baseURI)
  if (url.protocol !== location.protocol || url.host !== location.host ||
      !url.pathname.startsWith('/api/plugins/' + page.name + '/')) {
    throw new Error('This page can only access its own plugin.')
  }
  return fetch(url, { ...init, credentials: 'omit', redirect: 'error' })
}
export async function fetchJSON(path, init) {
  const response = await authedFetch(path, init)
  if (!response.ok) {
    const problem = response.status === 404 ? 'The plugin route is unavailable. Check whether the gateway needs a restart.' :
      response.status === 403 ? 'This connection cannot make that change.' :
      'The plugin could not finish this request. Check its connection and try again.'
    throw Object.assign(new Error(problem), { status: response.status, body: await response.text() })
  }
  if (response.status === 204) return null
  const body=await response.text()
  return body ? JSON.parse(body) : null
}
function socketsUnsupported() {
  return Promise.reject(new Error("Live connections from plugin pages aren’t supported in HQ Bot yet."));
}

// The dashboard's own API client is not offered: each call says so (plugins use fetchJSON for their routes).
const api = new Proxy({}, {
  get(_target, key) {
    if (typeof key !== "string" || key === "then") return undefined;
    return () => Promise.reject(new Error(`The Hermes dashboard’s ${key}() isn’t available in HQ Bot.`));
  },
});

// MARK: - Utilities (web/src/lib/utils.ts)

export function cn(...inputs) {
  const out = [];
  const add = (value) => {
    if (!value) return;
    if (typeof value === "string" || typeof value === "number") out.push(String(value));
    else if (Array.isArray(value)) value.forEach(add);
    else if (typeof value === "object") for (const key of Object.keys(value)) if (value[key]) out.push(key);
  };
  inputs.forEach(add);
  return out.join(" ");
}

export function timeAgo(ts) {
  const delta = Date.now() / 1000 - ts;
  if (delta < 60) return "just now";
  if (delta < 3600) return `${Math.floor(delta / 60)}m ago`;
  if (delta < 86400) return `${Math.floor(delta / 3600)}h ago`;
  if (delta < 172800) return "yesterday";
  return `${Math.floor(delta / 86400)}d ago`;
}

export function isoTimeAgo(iso) {
  const delta = (Date.now() - new Date(iso).getTime()) / 1000;
  if (delta < 0 || Number.isNaN(delta)) return "unknown";
  if (delta < 60) return "just now";
  if (delta < 3600) return `${Math.floor(delta / 60)}m ago`;
  if (delta < 86400) return `${Math.floor(delta / 3600)}h ago`;
  return `${Math.floor(delta / 86400)}d ago`;
}

// MARK: - Hooks (@nous-research/ui hooks)

function useToast(duration = 3000) {
  const [toast, setToast] = useState(null);
  const timer = useRef(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const showToast = useCallback((message, type) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ message, type });
    timer.current = setTimeout(() => setToast(null), duration);
  }, [duration]);
  return { showToast, toast };
}

function useConfirmDelete({ onDelete }) {
  const [pendingId, setPendingId] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const requestDelete = useCallback((id) => setPendingId(id), []);
  const cancel = useCallback(() => { if (!isDeleting) setPendingId(null); }, [isDeleting]);
  const confirm = useCallback(async () => {
    if (pendingId === null) return;
    setIsDeleting(true);
    try { await onDelete(pendingId); setPendingId(null); } catch { /* the dialog stays open */ } finally { setIsDeleting(false); }
  }, [pendingId, onDelete]);
  return { cancel, confirm, isDeleting, isOpen: pendingId !== null, pendingId, requestDelete };
}

const I18nContext = createContext(null);
function useI18n() {
  const context = useContext(I18nContext);
  if (context) return context;
  const locale = (navigator.language || "en").split("-")[0];
  // The dashboard's `t` is its translation table; plugins read their own strings, so an empty table that answers
  // any key with "" keeps `t.common.save ?? "Save"` working.
  const table = new Proxy({}, { get: (_t, key) => (key === Symbol.toPrimitive ? () => "" : typeof key === "string" ? table : undefined) });
  return { locale, setLocale() {}, t: table };
}

// MARK: - Components (HQ-styled; class names are in the page's stylesheet)

function Card({ className, ...props }) { return <div className={cn("hq-card", className)} {...props} />; }
function CardHeader({ className, ...props }) { return <div className={cn("hq-card-header", className)} {...props} />; }
function CardTitle({ className, ...props }) { return <h3 className={cn("hq-card-title", className)} {...props} />; }
function CardDescription({ className, ...props }) { return <p className={cn("hq-card-description", className)} {...props} />; }
function CardContent({ className, ...props }) { return <div className={cn("hq-card-content", className)} {...props} />; }

function Badge({ className, tone = "default", ...props }) {
  return <span className={cn("hq-badge", `hq-badge-${tone}`, className)} {...props} />;
}

function Button({ className, destructive, ghost, invert, outlined, size, prefix, suffix, type, children, ...props }) {
  const kind = destructive ? (ghost || outlined ? "hq-button-destructive-plain" : "hq-button-destructive")
    : ghost ? "hq-button-ghost" : outlined || invert ? "hq-button-outlined" : "hq-button-filled";
  return (
    <button type={type || "button"} className={cn("hq-button", kind, size ? `hq-button-${size}` : "", className)} {...props}>
      {prefix}{children}{suffix}
    </button>
  );
}

const Input = React.forwardRef(function Input({ className, ...props }, ref) {
  return <input ref={ref} className={cn("hq-input", className)} {...props} />;
});

function Label({ className, ...props }) { return <label className={cn("hq-label", className)} {...props} />; }

function Separator({ className, orientation = "horizontal", ...props }) {
  return <div role="separator" aria-orientation={orientation} className={cn("hq-separator", orientation === "vertical" ? "hq-separator-v" : "", className)} {...props} />;
}

function Checkbox({ className, checked, defaultChecked, onCheckedChange, disabled, id, ...props }) {
  const [own, setOwn] = useState(!!defaultChecked);
  const on = checked === undefined ? own : checked === true;
  return (
    <button type="button" role="checkbox" id={id} aria-checked={checked === "indeterminate" ? "mixed" : on} disabled={disabled}
            data-state={checked === "indeterminate" ? "indeterminate" : on ? "checked" : "unchecked"}
            className={cn("hq-checkbox peer", className)}
            onClick={() => { const next = !on; if (checked === undefined) setOwn(next); onCheckedChange && onCheckedChange(next); }} {...props}>
      {on ? <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.2 5 8.6l4.6-5.2" /></svg> : null}
    </button>
  );
}

function SelectOption() { return null; }

function selectOptions(children) {
  const out = [];
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.props.value !== undefined) {
      out.push({ value: String(child.props.value), label: typeof child.props.children === "string" ? child.props.children : String(child.props.value), disabled: !!child.props.disabled });
    } else if (child.props.children) {
      out.push(...selectOptions(child.props.children));
    }
  });
  return out;
}

// A native <select>: the system's own picker on iPhone and a menu on the Mac.
function Select({ children, className, disabled, id, onValueChange, placeholder, style, value }) {
  const options = useMemo(() => selectOptions(children), [children]);
  const known = options.some((o) => o.value === value);
  return (
    <div className={cn("hq-select", className)} style={style}>
      <select id={id} disabled={disabled} value={known ? value : ""} onChange={(e) => onValueChange && onValueChange(e.target.value)}>
        {!known ? <option value="" disabled>{placeholder || value || ""}</option> : null}
        {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
      </select>
      <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3" /></svg>
    </div>
  );
}

function Tabs({ children, className, defaultValue }) {
  const [active, setActive] = useState(defaultValue);
  return <div className={cn("hq-tabs", className)}>{typeof children === "function" ? children(active, setActive) : children}</div>;
}
function TabsList({ className, ...props }) { return <div role="tablist" className={cn("hq-tabs-list", className)} {...props} />; }
function TabsTrigger({ active, className, value: _value, ...props }) {
  return <button type="button" role="tab" aria-selected={!!active} data-state={active ? "active" : "inactive"} className={cn("hq-tabs-trigger", className)} {...props} />;
}

const DialogContext = createContext({ open: false, setOpen() {} });

function Dialog({ open, defaultOpen, onOpenChange, children }) {
  const [own, setOwn] = useState(!!defaultOpen);
  const shown = open === undefined ? own : open;
  const setOpen = useCallback((next) => { if (open === undefined) setOwn(next); onOpenChange && onOpenChange(next); }, [open, onOpenChange]);
  return <DialogContext.Provider value={{ open: shown, setOpen }}>{children}</DialogContext.Provider>;
}

function withClick(child, onClick) {
  return React.cloneElement(child, { onClick: (event) => { child.props.onClick && child.props.onClick(event); if (!event.defaultPrevented) onClick(); } });
}

function DialogTrigger({ asChild, children, ...props }) {
  const { setOpen } = useContext(DialogContext);
  if (asChild && React.isValidElement(children)) return withClick(children, () => setOpen(true));
  return <button type="button" onClick={() => setOpen(true)} {...props}>{children}</button>;
}

function DialogClose({ asChild, children, className, ...props }) {
  const { setOpen } = useContext(DialogContext);
  if (asChild && React.isValidElement(children)) return withClick(children, () => setOpen(false));
  return <button type="button" className={className} onClick={() => setOpen(false)} {...props}>{children}</button>;
}

function Overlay({ onDismiss, children, label }) {
  useEffect(() => {
    const key = (event) => { if (event.key === "Escape") onDismiss(); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onDismiss]);
  return ReactDOM.createPortal(
    <div className="hq-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onDismiss(); }}>
      <div className="hq-dialog" role="dialog" aria-modal="true" aria-label={label}>{children}</div>
    </div>,
    document.body,
  );
}

function DialogContent({ className, children, showCloseButton = true, onEscapeKeyDown: _esc, onPointerDownOutside: _out, onInteractOutside: _int, ...props }) {
  const { open, setOpen } = useContext(DialogContext);
  if (!open) return null;
  return (
    <Overlay onDismiss={() => setOpen(false)}>
      <div className={cn("hq-dialog-body", className)} {...props}>
        {children}
        {showCloseButton ? (
          <button type="button" className="hq-dialog-x" aria-label="Close" onClick={() => setOpen(false)}>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" /></svg>
          </button>
        ) : null}
      </div>
    </Overlay>
  );
}
function DialogHeader({ className, ...props }) { return <div className={cn("hq-dialog-header", className)} {...props} />; }
function DialogFooter({ className, ...props }) { return <div className={cn("hq-dialog-footer", className)} {...props} />; }
function DialogTitle({ className, ...props }) { return <h2 className={cn("hq-dialog-title", className)} {...props} />; }
function DialogDescription({ className, ...props }) { return <p className={cn("hq-dialog-description", className)} {...props} />; }

function ConfirmDialog({ open, title, description, confirmLabel = "Confirm", cancelLabel = "Cancel", destructive, loading, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <Overlay onDismiss={() => { if (!loading) onCancel(); }} label={title}>
      <div className="hq-dialog-body hq-confirm">
        <h2 className="hq-dialog-title">{title}</h2>
        {description ? <p className="hq-dialog-description">{description}</p> : null}
        <div className="hq-dialog-footer">
          <Button outlined disabled={loading} onClick={onCancel}>{cancelLabel}</Button>
          <Button destructive={destructive} disabled={loading} onClick={onConfirm}>{loading ? "…" : confirmLabel}</Button>
        </div>
      </div>
    </Overlay>
  );
}

function Toast({ toast }) {
  if (!toast) return null;
  return ReactDOM.createPortal(
    <div className={cn("hq-toast", toast.type === "error" ? "hq-toast-error" : "hq-toast-success")} role="status">{toast.message}</div>,
    document.body,
  );
}

function PluginSlot() { return null; }

// MARK: - Registry (web/src/plugins/registry.ts)

const registered = new Map();
const listeners = new Set();
let crashed = false;

function register(name, component) {
  registered.set(name, component);
  listeners.forEach((fn) => { try { fn(); } catch { /* ignore */ } });
}

window.__HERMES_PLUGINS__ = { register, registerSlot() {} };

window.__HERMES_PLUGIN_SDK__ = {
  sdkVersion: "1.1.0",
  React,
  hooks: { useState, useEffect, useCallback, useMemo, useRef, useContext, createContext, useToast, useConfirmDelete },
  api,
  fetchJSON,
  authedFetch,
  buildWsUrl: socketsUnsupported,
  buildWsAuthParam: socketsUnsupported,
  components: {
    Card, CardHeader, CardTitle, CardContent, CardDescription, Badge, Button, Checkbox, ConfirmDialog,
    Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
    Input, Label, Select, SelectOption, Separator, Tabs, TabsList, TabsTrigger, Toast, PluginSlot,
  },
  utils: { cn, timeAgo, isoTimeAgo },
  useI18n,
};

// MARK: - The page

class Boundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) {
    crashed = true;
    tell({ kind: "state", state: "crashed", message: String((error && error.message) || error).slice(0, 500) });
  }
  render() { return this.state.error ? null : this.props.children; }
}

function Page() {
  const [, setTick] = useState(0);
  useEffect(() => {
    const fn = () => setTick((n) => n + 1);
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, []);
  const Component = registered.get(page.name);
  useEffect(() => { if (Component) tell({ kind: "state", state: "ready" }); }, [Component]);
  if (!Component) return null;
  return <Boundary><Component /></Boundary>;
}

window.addEventListener("error", (event) => {
  if (event.target && event.target.id === "entry") {
    // The file itself didn't come. Hermes says whether it is missing or only not answering.
    void fetch(event.target.src).then((r) => r.status, () => 0).then((status) => tell({ state: status === 404 ? "no-files" : "no-answer" }));
    return;
  }
  if (registered.has(page.name) || crashed) return;
  tell({ kind: "state", state: "script-error", message: String(event.message || "Script error").slice(0, 300) });
}, true);

window.__HQ_HOST__ = {
  /** Called right after the plugin's bundle ran: give an async register a moment, then say it never came. */
  bundleRan() {
    if (registered.has(page.name)) return;
    setTimeout(() => {
      if (!registered.has(page.name)) tell({ kind: "state", state: "unregistered", names: [...registered.keys()].slice(0, 5) });
    }, 4000);
  },
  /** The app's palette changed (light/dark, skin): new CSS variables in place. */
  theme(css, dark) {
    const style = document.getElementById("hq-vars");
    if (style) style.textContent = css;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  },
  needsRestart() { show({ kind: "restart" }); },
  trouble(words) {
    if (words === troubleWords) return;
    troubleWords = words;
    redraw();
  },
};

function mount() {
  const root = document.getElementById("root");
  if (!root) return;
  root.hidden = phase.kind !== "ready";
  ReactDOMClient.createRoot(document.getElementById("bar")).render(<Bar />);
  ReactDOMClient.createRoot(document.getElementById("status")).render(<Status />);
  ReactDOMClient.createRoot(root).render(<I18nContext.Provider value={null}><Page /></I18nContext.Provider>);
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mount);
else mount();

window.addEventListener("DOMContentLoaded", () => window.__HQ_HOST__.bundleRan())
