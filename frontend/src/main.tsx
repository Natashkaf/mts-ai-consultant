import React from "react";
import ReactDOM from "react-dom/client";
import Assistant from "../src/components/Assistant";
import AppLayout from "../src/components/AppLayout";
import "../src/styles/main.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <div className="assistant-app-shell">
      <header className="assistant-header">
        <img
          src="/static/media/mts-logo.png"
          alt="МТС"
          className="assistant-header-logo"
        />
        <span className="assistant-header-title">ENERGYTOOL</span>
      </header>
      <AppLayout>
        <Assistant />
      </AppLayout>
    </div>
  </React.StrictMode>
);