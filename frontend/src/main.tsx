
import React from "react";
import ReactDOM from "react-dom/client";

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Root element was not found.");
}

const root = ReactDOM.createRoot(rootElement);
const currentPath = window.location.pathname.replace(/\/+$/, "") || "/";

function renderLoadError(title: string, error: unknown) {
  const message =
    error instanceof Error ? error.message : String(error);

  console.error(title, error);

  root.render(
    <React.StrictMode>
      <main
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          justifyContent: "center",
          alignItems: "center",
          padding: "24px",
          fontFamily: "Inter, Arial, sans-serif",
          background: "#f3f4f6",
          color: "#20242b",
        }}
      >
        <h1>{title}</h1>
        <p>{message}</p>
      </main>
    </React.StrictMode>
  );
}

if (currentPath === "/manager") {
  document.documentElement.dataset.app = "manager";

  import("./components/Manager")
    .then(({ default: ManagerPage }) => {
      root.render(
        <React.StrictMode>
          <ManagerPage />
        </React.StrictMode>
      );
    })
    .catch((error: unknown) => {
      renderLoadError(
        "Не удалось загрузить страницу менеджера",
        error
      );
    });
} else if (currentPath === "/") {
  document.documentElement.dataset.app = "assistant";

  Promise.all([
    import("./components/Assistant"),
    import("./components/AppLayout"),
    import("./styles/main.css"),
  ])
    .then(([{ default: Assistant }, { default: AppLayout }]) => {
      root.render(
        <React.StrictMode>
          <div className="assistant-app-shell">
            <header className="assistant-header">
              <img
                src="/static/media/mts-logo.png"
                alt="МТС"
                className="assistant-header-logo"
              />
              <span className="assistant-header-title">
                ENERGYTOOL
              </span>
            </header>

            <AppLayout>
              {(conversationId) => (
                <Assistant conversationId={conversationId} />
              )}
            </AppLayout>
          </div>
        </React.StrictMode>
      );
    })
    .catch((error: unknown) => {
      renderLoadError(
        "Не удалось загрузить приложение",
        error
      );
    });
} else {
  document.documentElement.dataset.app = "not-found";

  import("./components/NotFound")
    .then(({ default: NotFound }) => {
      root.render(
        <React.StrictMode>
          <NotFound />
        </React.StrictMode>
      );
    })
    .catch((error: unknown) => {
      renderLoadError(
        "Ошибка загрузки страницы 404",
        error
      );
    });
}
