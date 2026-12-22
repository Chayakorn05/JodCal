import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource-variable/anuphan";
import "./styles/base.css";
import "./styles/home.css";
import "./styles/log.css";
import "./styles/progress.css";
import "./styles/account.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
