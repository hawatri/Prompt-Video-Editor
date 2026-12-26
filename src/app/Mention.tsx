/** @jsxImportSource #ui */
// Naming templates and files inside a request, and showing which style is chosen.
import { LayoutTemplate, X } from "lucide-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { AIMS, type Aim, type Asset } from "../../shared/model.ts";
import { edit, loadTemplates, set, setTemplates, useStore } from "./store.ts";

const useTemplates = () => { const list = useStore((s) => s.templates); useEffect(() => { if (!list.length) void loadTemplates(); }, []); return list; };

/** What one reference is for, when it should not decide everything. */
export const AimPick = ({ a }: { a: Asset }) => <select aria-label={`What to take from ${a.name}`} title="What the agents take from this reference" value={a.aim ?? ""} onChange={(e) => void edit([{ type: "assetRole", id: a.id, role: "reference", aim: (e.target.value || null) as Aim | null }], "Set what a reference is for")}>
  <option value="">Everything</option>{Object.entries(AIMS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;

/** The template chosen for this project, or a way to choose one. */
export function TemplateButton({ small }: { small?: boolean }) {
  const ids = useStore((s) => s.project!.templates), all = useTemplates(), names = (ids ?? []).map((id) => all.find((t) => t.id === id)?.name ?? id);
  return <span className={small ? "tpl small" : "tpl"}><button type="button" title={names.length ? `Template: ${names.join(", ")}. Click to change it` : "Optional: choose an editing style for the agents to follow"} onClick={() => set({ dialog: "templates" })}><LayoutTemplate /><span>{names.length ? names.join(" + ") : small ? "Template" : "Choose a template"}</span></button>
    {names.length ? <button type="button" className="icon" aria-label="Stop using the template" title="Stop using it" onClick={() => void setTemplates([])}><X /></button> : null}</span>;
}

/** A sent request, with the templates it names picked out. */
export function Asked({ text }: { text: string }) {
  const all = useTemplates();
  return <>{text.split(/([@/][a-z0-9][\w-]*)/gi).map((x, i) => { const t = i % 2 ? all.find((y) => y.id === x.slice(1).toLowerCase()) : null; return t ? <em key={i} className="ment" title={t.about}>{t.name}</em> : x; })}</>;
}

type Item = { key: string; label: string; note: string; put: string };
/** A text box where @ or / opens a list of templates, and @ also lists the project's files. */
export function MentionBox({ value, onText, onSend, onOther, box, ...rest }: { value: string; onText: (v: string) => void; onSend?: () => void; onOther?: () => void; box?: RefObject<HTMLTextAreaElement | null>; placeholder: string; "aria-label": string }) {
  const all = useTemplates(), assets = useStore((s) => s.project!.assets), mine = useRef<HTMLTextAreaElement>(null), ref = box ?? mine;
  const [open, setOpen] = useState<{ from: number; sign: string; q: string } | null>(null), [at, setAt] = useState(0), caret = useRef<number | null>(null);
  useEffect(() => { if (caret.current !== null) { ref.current?.setSelectionRange(caret.current, caret.current); caret.current = null; } }, [value]);
  const look = (t: HTMLTextAreaElement) => {
    const m = t.selectionStart === t.selectionEnd ? /(?:^|[\s(])([@/])([^\s@/]*)$/.exec(t.value.slice(0, t.selectionStart)) : null;
    setOpen((o) => { if (!m) return null; if (!o || o.q !== m[2]) setAt(0); return { from: t.selectionStart - m[2].length - 1, sign: m[1], q: m[2].toLowerCase() }; });
  };
  const has = (s: string) => s.toLowerCase().includes(open!.q) || s.toLowerCase().replace(/[\s_-]/g, "").includes(open!.q.replace(/[_-]/g, ""));
  const files: Item[] = open?.sign === "@" ? assets.filter((a) => !a.madeBy && has(a.name)).sort((a, b) => +!!b.role - +!!a.role).slice(0, 6).map((a) => ({ key: a.id, label: a.name, note: a.role ? "Reference" : a.kind === "audio" ? "Sound" : a.kind === "image" ? "Picture" : "Clip", put: `"${a.name}"` })) : [];
  const styles: Item[] = open ? all.filter((t) => has(t.id) || has(t.name)).map((t) => ({ key: t.id, label: t.name, note: t.about, put: "@" + t.id })) : [];
  const items = open ? (open.q ? [...styles, ...files] : [...files.filter((f) => f.note === "Reference"), ...styles, ...files.filter((f) => f.note !== "Reference")]) : [];
  const choose = (x: Item) => {
    const end = open!.from + 1 + open!.q.length, after = value.slice(end), next = value.slice(0, open!.from) + x.put + (/^\s/.test(after) ? "" : " ");
    caret.current = next.length;
    onText(next + after);
    setOpen(null);
    ref.current?.focus();
  };
  return <div className="mentions">
    {items.length ? <div className="results" role="listbox" id="mention-list" aria-label="Templates and files">{items.map((x, i) => <button type="button" key={x.key} id={`mention-${i}`} role="option" aria-selected={i === at} ref={(el) => { if (i === at) el?.scrollIntoView({ block: "nearest" }); }} className={i === at ? "on" : ""} onPointerDown={(e) => { e.preventDefault(); choose(x); }}><b>{x.label}</b><small>{x.note}</small></button>)}</div> : null}
    <textarea {...rest} ref={ref} rows={3} value={value} role="combobox" aria-autocomplete="list" aria-expanded={items.length > 0} aria-controls="mention-list" aria-activedescendant={items.length ? `mention-${at}` : undefined}
      onChange={(e) => { onText(e.target.value); look(e.target); }} onClick={(e) => look(e.currentTarget)} onBlur={() => setOpen(null)} onKeyUp={(e) => { if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) look(e.currentTarget); }}
      onKeyDown={(e) => {
        if (items.length) {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); return setAt((at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length); }
          if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); return choose(items[Math.min(at, items.length - 1)]); }
          if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return setOpen(null); }
        }
        if (onOther && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) { e.preventDefault(); return onOther(); }
        if (onSend && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); onSend(); }
      }} /></div>;
}
