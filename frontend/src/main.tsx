import React from "react";
import ReactDOM from "react-dom/client";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element was not found.");
}

const root = ReactDOM.createRoot(rootElement);
const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";
const isManagerRoute = currentPath === "/manager";
const isManagerCandidatesRoute = currentPath === "/manager/candidate";

if (isManagerRoute || isManagerCandidatesRoute) {
  document.documentElement.dataset.app = "manager";

  const loadManagerPage = isManagerCandidatesRoute
    ? import("./components/ManagerCandidates")
    : import("./components/Manager");

  loadManagerPage.then(({ default: ManagerPage }) => {
    root.render(
      <React.StrictMode>
        <ManagerPage />
      </React.StrictMode>
    );
  });
} else {
  document.documentElement.dataset.app = "assistant";

  Promise.all([
    import("./components/Assistant"),
    import("./components/AppLayout"),
    import("./styles/main.css"),
  ]).then(([{ default: Assistant }, { default: AppLayout }]) => {
    root.render(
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
  });
}