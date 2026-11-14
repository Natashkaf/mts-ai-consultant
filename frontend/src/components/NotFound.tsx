
import { useEffect } from "react";
import AssistantMascot from "./AssistantMascot";
import "../styles/NotFound.css";

export default function NotFound() {
  const requestedPath = window.location.pathname;

  useEffect(() => {
    document.title = "404 — Страница не найдена | ENERGYTOOL";
  }, []);

  return (
    <main className="not-found-page">
      <section className="not-found-panel">
        <div className="not-found-brand">
          <span className="not-found-brand-mark">МТС</span>
          <span className="not-found-brand-name">
            ENERGYTOOL
          </span>
        </div>

        <div className="not-found-mascot">
          <AssistantMascot emotion="error" />
        </div>

        <div className="not-found-code">404</div>

        <h1>Кажется, мы заблудились</h1>

        <p className="not-found-description">
          Такой страницы не существует. Возможно, адрес был
          изменён, страница удалена или ссылка содержит ошибку.
        </p>

        <div className="not-found-request">
          <span>Запрошенный адрес</span>
          <code>{requestedPath}</code>
        </div>

        <a href="/" className="not-found-home">
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M3 10.5 12 3l9 7.5M5.5 9v11h13V9M9.5 20v-7h5v7"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>Вернуться на главную</span>
        </a>
      </section>
    </main>
  );
}
