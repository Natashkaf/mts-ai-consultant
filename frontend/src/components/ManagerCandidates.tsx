import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  getCandidateDecision,
  readCandidateDecisions,
  readManagerCandidates,
  saveCandidateDecisions,
  saveManagerCandidates,
  type CandidateDecisionStatus,
  type CandidateDecisions,
  type ManagerCandidateRecord,
} from "../utils/managerCandidates";
import "../styles/Manager.css";

type CandidateFilter = "all" | CandidateDecisionStatus;

type CandidateFormValues = {
  name: string;
  product: string;
  phone: string;
  email: string;
  resumeUrl: string;
  additionalInfo: string;
};

const EMPTY_CANDIDATE_FORM: CandidateFormValues = {
  name: "",
  product: "",
  phone: "",
  email: "",
  resumeUrl: "",
  additionalInfo: "",
};

const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatDate(value: string | null): string {
  if (!value) return "Дата не указана";

  const timestamp = Date.parse(value);

  return Number.isNaN(timestamp)
    ? value
    : dateFormatter.format(timestamp);
}

function normalizeSearchValue(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]/g, "");
}

function matchesSearch(record: ManagerCandidateRecord, query: string): boolean {
  const normalizedQuery = normalizeSearchValue(query);
  if (!normalizedQuery) return true;

  return [
    record.name,
    record.phone,
    record.email,
    record.product,
    record.additionalInfo,
    record.resumeUrl ?? "",
  ]
    .map(normalizeSearchValue)
    .some((value) => value.includes(normalizedQuery));
}

function getStatusLabel(status: CandidateDecisionStatus): string {
  if (status === "approved") return "Одобрен";
  if (status === "rejected") return "Отклонён";
  return "На рассмотрении";
}

function messageAuthor(role: string): string {
  if (role === "assistant") return "Ассистент МТС";
  if (role === "user") return "Кандидат";
  return "Сообщение";
}

function createCandidateId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `manual-${crypto.randomUUID()}`;
  }

  return `manual-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function IconArrowLeft() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <path
        d="M19 12H5m0 0 6-6m-6 6 6 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" aria-hidden="true">
      <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="m16 16 4.2 4.2"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <path d="M12 5v14M5 12h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

export default function ManagerCandidates() {
  const [candidates, setCandidates] = useState<ManagerCandidateRecord[]>(() =>
    readManagerCandidates()
  );

  const [decisions, setDecisions] = useState<CandidateDecisions>(() =>
    readCandidateDecisions()
  );

  const [activeFilter, setActiveFilter] =
    useState<CandidateFilter>("pending");

  const [searchQuery, setSearchQuery] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [candidateForm, setCandidateForm] =
    useState<CandidateFormValues>(EMPTY_CANDIDATE_FORM);
  const [formError, setFormError] = useState("");
  const [storageError, setStorageError] = useState("");

  useEffect(() => {
    const syncFromStorage = () => {
      setCandidates(readManagerCandidates());
      setDecisions(readCandidateDecisions());
    };

    window.addEventListener("storage", syncFromStorage);
    return () => window.removeEventListener("storage", syncFromStorage);
  }, []);

  useEffect(() => {
    if (!isAddOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsAddOpen(false);
        setFormError("");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isAddOpen]);

  const counts = useMemo(() => {
    return candidates.reduce(
      (result, candidate) => {
        const status = getCandidateDecision(decisions, candidate.id).status;
        result.all += 1;
        result[status] += 1;
        return result;
      },
      { all: 0, pending: 0, approved: 0, rejected: 0 }
    );
  }, [candidates, decisions]);

  const visibleCandidates = useMemo(() => {
    return candidates.filter((candidate) => {
      const status = getCandidateDecision(decisions, candidate.id).status;
      const matchesFilter =
        activeFilter === "all" || status === activeFilter;

      return matchesFilter && matchesSearch(candidate, searchQuery);
    });
  }, [candidates, decisions, activeFilter, searchQuery]);

  const updateDecision = (
    candidateId: string,
    status: CandidateDecisionStatus,
    reason = ""
  ) => {
    const next: CandidateDecisions = {
      ...decisions,
      [candidateId]: {
        status,
        reason: status === "rejected" ? reason.trim() : "",
        updatedAt: new Date().toISOString(),
      },
    };

    if (!saveCandidateDecisions(next)) {
      setStorageError("Не удалось сохранить решение. Проверьте доступность хранилища браузера.");
      return;
    }

    setStorageError("");
    setDecisions(next);
    setRejectingId(null);
    setRejectionReason("");
  };

  const openRejectForm = (candidateId: string) => {
    setRejectingId(candidateId);
    setRejectionReason("");
    setExpandedId(candidateId);
  };

  const openAddForm = () => {
    setCandidateForm(EMPTY_CANDIDATE_FORM);
    setFormError("");
    setIsAddOpen(true);
  };

  const closeAddForm = () => {
    setIsAddOpen(false);
    setFormError("");
  };

  const updateCandidateForm = (field: keyof CandidateFormValues, value: string) => {
    setCandidateForm((current) => ({ ...current, [field]: value }));
    if (formError) setFormError("");
  };

  const addCandidate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const name = candidateForm.name.trim();
    const product = candidateForm.product.trim();
    const phone = candidateForm.phone.trim();
    const email = candidateForm.email.trim();
    const resumeUrl = candidateForm.resumeUrl.trim();
    const additionalInfo = candidateForm.additionalInfo.trim();

    if (!name) {
      setFormError("Укажите имя кандидата.");
      return;
    }

    if (!product) {
      setFormError("Укажите должность или вакансию.");
      return;
    }

    if (!phone && !email) {
      setFormError("Укажите хотя бы один способ связи: телефон или почту.");
      return;
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setFormError("Проверьте формат электронной почты.");
      return;
    }

    if (resumeUrl) {
      try {
        const parsedUrl = new URL(resumeUrl);
        if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
          setFormError("Ссылка на резюме должна начинаться с http:// или https://.");
          return;
        }
      } catch {
        setFormError("Введите корректную ссылку на резюме или портфолио.");
        return;
      }
    }

    const candidate: ManagerCandidateRecord = {
      id: createCandidateId(),
      category: "resume",
      name,
      product,
      phone,
      email,
      additionalInfo,
      updatedAt: new Date().toISOString(),
      messages: [],
      hasMore: false,
      source: "manual",
      resumeUrl,
    };

    const nextCandidates = [candidate, ...candidates];

    if (!saveManagerCandidates(nextCandidates)) {
      setFormError("Не удалось сохранить кандидата. Возможно, хранилище браузера переполнено или недоступно.");
      return;
    }

    setCandidates(nextCandidates);
    setActiveFilter("pending");
    setSearchQuery("");
    setExpandedId(candidate.id);
    setStorageError("");
    setCandidateForm(EMPTY_CANDIDATE_FORM);
    setIsAddOpen(false);
  };

  return (
    <main className="manager-candidates-page">
      <div className="manager-candidates-content">
        <header className="manager-candidates-header">
          <div className="manager-candidates-heading">
            <p className="manager-candidates-eyebrow">ENERGYTOOL / MANAGER</p>
            <h1>Отбор кандидатов</h1>
            <p className="manager-candidates-description">
              Рассматривайте резюме, добавляйте кандидатов и фиксируйте решение по каждому.
            </p>
          </div>

          <div className="manager-candidates-header-actions">
            <button
              type="button"
              className="manager-candidates-add"
              onClick={openAddForm}
            >
              <IconPlus />
              <span>Добавить кандидата</span>
            </button>

            <a className="manager-candidates-back" href="/manager">
              <IconArrowLeft />
              <span>К заявкам</span>
            </a>
          </div>
        </header>

        <div className="manager-candidates-toolbar">
          <div
            className="manager-candidates-filters"
            role="tablist"
            aria-label="Фильтр кандидатов"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === "pending"}
              data-active={activeFilter === "pending"}
              onClick={() => setActiveFilter("pending")}
            >
              На рассмотрении <span>{counts.pending}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === "approved"}
              data-active={activeFilter === "approved"}
              onClick={() => setActiveFilter("approved")}
            >
              Одобрены <span>{counts.approved}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === "rejected"}
              data-active={activeFilter === "rejected"}
              onClick={() => setActiveFilter("rejected")}
            >
              Отклонены <span>{counts.rejected}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeFilter === "all"}
              data-active={activeFilter === "all"}
              onClick={() => setActiveFilter("all")}
            >
              Все <span>{counts.all}</span>
            </button>
          </div>

          <label className="manager-candidates-search">
            <span className="manager-candidates-search-icon">
              <IconSearch />
            </span>

            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Имя, телефон, почта"
              aria-label="Поиск кандидатов"
              autoComplete="off"
              spellCheck={false}
            />

            {searchQuery && (
              <button
                type="button"
                aria-label="Очистить поиск"
                onClick={() => setSearchQuery("")}
              >
                ×
              </button>
            )}
          </label>
        </div>

        {storageError && (
          <p className="manager-candidates-storage-error" role="alert">
            {storageError}
          </p>
        )}

        {visibleCandidates.length === 0 ? (
          <section className="manager-candidates-empty">
            <div className="manager-candidates-empty-mark" aria-hidden="true">
              {searchQuery.trim() ? "⌕" : "—"}
            </div>

            <h2>
              {candidates.length === 0
                ? "Кандидатов пока нет"
                : searchQuery.trim()
                  ? "Ничего не найдено"
                  : "В этом разделе пока пусто"}
            </h2>

            <p>
              {candidates.length === 0
                ? "Добавьте кандидата вручную или откройте раздел «Резюме» в менеджере, чтобы загрузить обращения из диалогов ассистента."
                : "Измените фильтр или поисковый запрос, чтобы увидеть другие резюме."}
            </p>

            {candidates.length === 0 && (
              <button
                type="button"
                className="manager-candidates-empty-link"
                onClick={openAddForm}
              >
                <IconPlus />
                Добавить первого кандидата
              </button>
            )}

            {candidates.length > 0 && searchQuery.trim() && (
              <button
                type="button"
                className="manager-candidates-empty-link"
                onClick={() => setSearchQuery("")}
              >
                Очистить поиск
              </button>
            )}
          </section>
        ) : (
          <section className="manager-candidate-list" aria-label="Кандидаты">
            {visibleCandidates.map((candidate, index) => {
              const decision = getCandidateDecision(decisions, candidate.id);
              const expanded = expandedId === candidate.id;
              const rejectionOpen = rejectingId === candidate.id;

              return (
                <article
                  className="manager-candidate-card"
                  key={candidate.id}
                  data-status={decision.status}
                  data-expanded={expanded}
                >
                  <button
                    type="button"
                    className="manager-candidate-summary"
                    aria-expanded={expanded}
                    onClick={() => {
                      setExpandedId(expanded ? null : candidate.id);

                      if (rejectionOpen) {
                        setRejectingId(null);
                        setRejectionReason("");
                      }
                    }}
                  >
                    <span className="manager-candidate-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>

                    <span className="manager-candidate-main">
                      <strong>{candidate.name}</strong>

                      <span>
                        {candidate.product || "Должность не указана"}
                        <i aria-hidden="true">·</i>
                        {formatDate(candidate.updatedAt)}
                      </span>
                    </span>

                    {candidate.source === "manual" && (
                      <span className="manager-candidate-source">Добавлен вручную</span>
                    )}

                    <span
                      className={`manager-candidate-status manager-candidate-status--${decision.status}`}
                    >
                      {getStatusLabel(decision.status)}
                    </span>

                    <span
                      className="manager-candidate-chevron"
                      aria-hidden="true"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="19"
                        height="19"
                        fill="none"
                      >
                        <path
                          d="m6 9 6 6 6-6"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </span>
                  </button>

                  {expanded && (
                    <div className="manager-candidate-details">
                      <div className="manager-candidate-fields">
                        <div>
                          <span>Имя кандидата</span>
                          <strong>{candidate.name}</strong>
                        </div>

                        <div>
                          <span>Позиция</span>
                          <strong>{candidate.product || "Не указана"}</strong>
                        </div>

                        <div>
                          <span>Телефон</span>
                          <strong>{candidate.phone || "Не указан"}</strong>
                        </div>

                        <div>
                          <span>Электронная почта</span>
                          <strong>{candidate.email || "Не указана"}</strong>
                        </div>
                      </div>

                      {candidate.resumeUrl && (
                        <a
                          className="manager-candidate-resume-link"
                          href={candidate.resumeUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Открыть резюме или портфолио
                        </a>
                      )}

                      <section className="manager-candidate-description">
                        <h3>Дополнительная информация</h3>
                        <p>
                          {candidate.additionalInfo ||
                            "Дополнительная информация не указана."}
                        </p>
                      </section>

                      {candidate.messages.length > 0 && (
                        <section className="manager-candidate-dialogue">
                          <h3>История общения</h3>

                          <div className="manager-candidate-messages">
                            {candidate.messages.map((message) => (
                              <div
                                className="manager-candidate-message"
                                key={message.id}
                                data-role={message.role}
                              >
                                <div>
                                  <strong>
                                    {messageAuthor(message.role)}
                                  </strong>

                                  {message.createdAt && (
                                    <time>
                                      {formatDate(message.createdAt)}
                                    </time>
                                  )}
                                </div>

                                <p>{message.text}</p>
                              </div>
                            ))}
                          </div>

                          {candidate.hasMore && (
                            <p className="manager-candidate-history-note">
                              В истории есть более ранние сообщения, которые
                              не вошли в текущую выгрузку.
                            </p>
                          )}
                        </section>
                      )}

                      {decision.status !== "pending" && (
                        <div
                          className={`manager-candidate-decision-note manager-candidate-decision-note--${decision.status}`}
                        >
                          <strong>
                            {decision.status === "approved"
                              ? "Кандидат одобрен"
                              : "Кандидат отклонён"}
                          </strong>

                          <span>
                            Решение сохранено: {formatDate(decision.updatedAt)}
                          </span>

                          {decision.status === "rejected" && (
                            <p>
                              {decision.reason ||
                                "Причина отказа не указана."}
                            </p>
                          )}

                          <button
                            type="button"
                            className="manager-candidate-reset"
                            onClick={() =>
                              updateDecision(candidate.id, "pending")
                            }
                          >
                            Вернуть на рассмотрение
                          </button>
                        </div>
                      )}

                      {decision.status === "pending" && !rejectionOpen && (
                        <div className="manager-candidate-actions">
                          <button
                            type="button"
                            className="manager-candidate-approve"
                            onClick={() =>
                              updateDecision(candidate.id, "approved")
                            }
                          >
                            <span aria-hidden="true">✓</span>
                            Одобрить кандидата
                          </button>

                          <button
                            type="button"
                            className="manager-candidate-reject"
                            onClick={() => openRejectForm(candidate.id)}
                          >
                            <span aria-hidden="true">×</span>
                            Отклонить
                          </button>
                        </div>
                      )}

                      {decision.status === "pending" && rejectionOpen && (
                        <div className="manager-candidate-rejection-form">
                          <label htmlFor={`candidate-reason-${candidate.id}`}>
                            Причина отказа <span>необязательно</span>
                          </label>

                          <textarea
                            id={`candidate-reason-${candidate.id}`}
                            value={rejectionReason}
                            onChange={(event) =>
                              setRejectionReason(event.target.value)
                            }
                            placeholder="Укажите причину отказа, если необходимо..."
                            rows={3}
                          />

                          <div className="manager-candidate-rejection-actions">
                            <button
                              type="button"
                              className="manager-candidate-reject-confirm"
                              onClick={() =>
                                updateDecision(
                                  candidate.id,
                                  "rejected",
                                  rejectionReason
                                )
                              }
                            >
                              Подтвердить отказ
                            </button>

                            <button
                              type="button"
                              className="manager-candidate-cancel"
                              onClick={() => {
                                setRejectingId(null);
                                setRejectionReason("");
                              }}
                            >
                              Отмена
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}

        <footer className="manager-candidates-footer">
          Решения и добавленные вручную кандидаты сохраняются в этом браузере и не отправляются на сервер.
        </footer>
      </div>

      {isAddOpen && (
        <div className="manager-candidates-modal-backdrop">
          <section
            className="manager-candidates-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manager-candidates-modal-title"
          >
            <header className="manager-candidates-modal-header">
              <div>
                <p className="manager-candidates-eyebrow">НОВАЯ ЗАПИСЬ</p>
                <h2 id="manager-candidates-modal-title">Добавить кандидата</h2>
                <p>Заполните карточку, чтобы включить кандидата в отбор.</p>
              </div>

              <button
                type="button"
                className="manager-candidates-modal-close"
                aria-label="Закрыть форму"
                onClick={closeAddForm}
              >
                ×
              </button>
            </header>

            <form className="manager-candidates-form" onSubmit={addCandidate}>
              <div className="manager-candidates-form-grid">
                <label className="manager-candidates-form-field">
                  <span>ФИО <i>*</i></span>
                  <input
                    type="text"
                    value={candidateForm.name}
                    onChange={(event) => updateCandidateForm("name", event.target.value)}
                    placeholder="Например, Иван Иванов"
                    autoComplete="name"
                    autoFocus
                    required
                  />
                </label>

                <label className="manager-candidates-form-field">
                  <span>Должность / вакансия <i>*</i></span>
                  <input
                    type="text"
                    value={candidateForm.product}
                    onChange={(event) => updateCandidateForm("product", event.target.value)}
                    placeholder="Например, Аналитик данных"
                    required
                  />
                </label>

                <label className="manager-candidates-form-field">
                  <span>Телефон</span>
                  <input
                    type="tel"
                    value={candidateForm.phone}
                    onChange={(event) => updateCandidateForm("phone", event.target.value)}
                    placeholder="+7 (___) ___-__-__"
                    autoComplete="tel"
                  />
                </label>

                <label className="manager-candidates-form-field">
                  <span>Электронная почта</span>
                  <input
                    type="email"
                    value={candidateForm.email}
                    onChange={(event) => updateCandidateForm("email", event.target.value)}
                    placeholder="name@example.com"
                    autoComplete="email"
                  />
                </label>

                <label className="manager-candidates-form-field manager-candidates-form-field--wide">
                  <span>Ссылка на резюме или портфолио</span>
                  <input
                    type="url"
                    value={candidateForm.resumeUrl}
                    onChange={(event) => updateCandidateForm("resumeUrl", event.target.value)}
                    placeholder="https://example.com/resume"
                  />
                </label>

                <label className="manager-candidates-form-field manager-candidates-form-field--wide">
                  <span>Опыт работы и комментарий</span>
                  <textarea
                    value={candidateForm.additionalInfo}
                    onChange={(event) => updateCandidateForm("additionalInfo", event.target.value)}
                    placeholder="Опыт, навыки, образование и заметки менеджера..."
                    rows={5}
                  />
                </label>
              </div>

              <p className="manager-candidates-form-hint">
                Обязательно укажите ФИО, должность и хотя бы один контакт — телефон или почту.
              </p>

              {formError && (
                <p className="manager-candidates-form-error" role="alert">
                  {formError}
                </p>
              )}

              <div className="manager-candidates-form-actions">
                <button
                  type="button"
                  className="manager-candidates-cancel"
                  onClick={closeAddForm}
                >
                  Отмена
                </button>
                <button type="submit" className="manager-candidates-submit">
                  Добавить в отбор
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
