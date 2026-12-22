// Lernoviq est la propriété de Zayd Fliyou. © 2026 Zayd Fliyou.
import "./lib/activation"; // en premier : retire le jeton de l'adresse avant tout le reste
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { initAnalytics } from "./lib/analytics";
import { registerServiceWorker } from "./lib/pwa";

initAnalytics();
registerServiceWorker();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
