import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { loadLang } from "./ui/lang.ts";
import "./styles.css";

// The words come first, so nothing flashes in English.
void loadLang().finally(() => createRoot(document.getElementById("root")!).render(<App />));
