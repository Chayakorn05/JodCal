import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { startServiceWorker } from "./updates";
import "@fontsource-variable/anuphan";
import "./styles/base.css";
import "./styles/home.css";
import "./styles/log.css";
import "./styles/progress.css";
import "./styles/account.css";

void startServiceWorker();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
