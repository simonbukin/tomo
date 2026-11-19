import { createRoot } from "react-dom/client";
import { App } from "./App";
import { bundledFontsLoaded } from "./fonts";
import "./styles/index.css";

void bundledFontsLoaded(document.fonts).then(() => createRoot(document.getElementById("root")!).render(<App />));
