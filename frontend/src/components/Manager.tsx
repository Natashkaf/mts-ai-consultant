import { useCallback, useEffect, useMemo, useState } from "react";
import {
  listManagerConversations,
  loadManagerConversation,
  type ManagerConversationDetail,
  type ManagerConversationSummary,
} from "../services/api";
import { readManagerCandidates, syncManagerCandidates, type ManagerCandidateRecord } from "../utils/managerCandidates";
import "../styles/Manager.css";

type ManagerCategory = "application" | "resume";
type ManagerTab = ManagerCategory;

type ManagerMessage = {
  id: string;
  role: string;
  text: string;
  createdAt: string | null;
};

type ManagerRecord = {
  id: string;
  category: ManagerCategory;
  name: string;
  product: string;
  phone: string;
  email: string;
  additionalInfo: string;
  updatedAt: string | null;
  messages: ManagerMessage[];
  hasMore: boolean;
  isDemo?: boolean;
};

const dateFormatter = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const FIELD_ALIASES: Record<string, string[]> = {
  name: ["name", "fullname", "clientname", "customername", "customerfullname", "leadname", "contactname", "fio", "фио", "имя", "имяклиента", "контактноелицо"],
  product: ["product", "productname", "producttitle", "selectedproduct", "service", "продукт", "названиепродукта", "интересующийпродукт"],
  phone: ["phone", "phonenumber", "mobile", "телефон", "номер телефона", "номер телефона клиента"],
  email: ["email", "e-mail", "mail", "почта", "электроннаяпочта", "адресэлектроннойпочты"],
  additionalInfo: ["additionalinfo", "additionalinformation", "comment", "description", "details", "notes", "дополнительнаяинформация", "комментарий", "описание", "пожелания", "примечание"],
};

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function normalizedKey(value: string): string {
  return value.toLocaleLowerCase("ru-RU").replace(/[\s_\-.:]/g, "");
}

function readStructuredFields(value: unknown, result: Record<string, string>, depth = 0) {
  if (depth > 5) return;
  const object = asObject(value);
  if (!object) return;

  for (const [key, rawValue] of Object.entries(object)) {
    const normalized = normalizedKey(key);
    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (!result[field] && aliases.some((alias) => normalized === normalizedKey(alias))) {
        const text = asText(rawValue);
        if (text) result[field] = text;
      }
    }
    if (asObject(rawValue)) readStructuredFields(rawValue, result, depth + 1);
  }
}

function readLabeledValue(text: string, labels: string[]): string {
  const escaped = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const expression = new RegExp(`^\\s*(?:[-*•]\\s*)?(?:${escaped.join("|")})\\s*[:：–—-]\\s*(.+?)\\s*$`, "im");
  return expression.exec(text)?.[1]?.trim() ?? "";
}

function readAdditionalInfo(text: string): string {
  const expression = /(?:дополнительная информация|комментарий|описание|пожелания)\s*[:：–—-]\s*([\s\S]+?)(?=\n\s*(?:фио|имя|продукт|телефон|номер телефона|почта|email|e-mail)\s*[:：–—-]|$)/i;
  return expression.exec(text)?.[1]?.trim() ?? "";
}

function categoryFrom(values: unknown[], text: string): ManagerCategory {
  const marker = values.map(asText).join(" ").toLocaleLowerCase("ru-RU");
  const combined = `${marker} ${text}`.toLocaleLowerCase("ru-RU");
  return /резюм|resume|cv\b|кандидат|соискател|опыт работы|ваканси/.test(combined)
    ? "resume"
    : "application";
}

function isRelevantSubmission(fields: Record<string, string>, category: ManagerCategory, text: string, hasSubmissionMarker: boolean): boolean {
  if (fields.phone || fields.email || fields.name || fields.product || fields.additionalInfo) return true;
  if (hasSubmissionMarker) return true;
  return category === "resume"
    ? /резюм|resume|cv\b|кандидат|соискател|ваканси/.test(text.toLocaleLowerCase("ru-RU"))
    : /заявк|оформить|оставить контакт|контактные данные|продукт|заказ|обращени/.test(text.toLocaleLowerCase("ru-RU"));
}

function toManagerRecord(
  summary: ManagerConversationSummary,
  detail: ManagerConversationDetail
): ManagerRecord | null {
  const messages: ManagerMessage[] = detail.messages.map((message, index) => ({
    id: asText(message.id) || `${summary.id}-${index}`,
    role: asText(message.role) || "message",
    text: asText(message.content) || asText(message.text),
    createdAt: asText(message.createdAt) || null,
  })).filter((message) => message.text.length > 0);

  const transcript = messages.map((message) => message.text).join("\n\n");
  const fields: Record<string, string> = {
    name: "",
    product: "",
    phone: "",
    email: "",
    additionalInfo: "",
  };

  readStructuredFields(summary, fields);
  readStructuredFields(detail.conversation, fields);
  for (const message of detail.messages) {
    readStructuredFields(message, fields);
    readStructuredFields(message.meta, fields);
    const content = asText(message.content) || asText(message.text);
    const jsonCandidate = content.match(/\{[\s\S]*\}/)?.[0];
    if (jsonCandidate) {
      try {
        readStructuredFields(JSON.parse(jsonCandidate), fields);
      } catch {
      }
    }
  }

  fields.name ||= readLabeledValue(transcript, ["ФИО", "Имя клиента", "Имя", "Name", "Full name"]);
  fields.product ||= readLabeledValue(transcript, ["Продукт", "Название продукта", "Интересующий продукт", "Product"]);
  fields.phone ||= readLabeledValue(transcript, ["Телефон", "Номер телефона", "Phone"]);
  fields.email ||= readLabeledValue(transcript, ["Почта", "Электронная почта", "Email", "E-mail"]);
  fields.additionalInfo ||= readLabeledValue(transcript, ["Дополнительная информация", "Комментарий", "Описание", "Пожелания"])
    || readAdditionalInfo(transcript);

  if (!fields.phone) fields.phone = transcript.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0]?.trim() ?? "";
  if (!fields.email) fields.email = transcript.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ?? "";

  const summaryObject = summary as Record<string, unknown>;
  const conversationObject = detail.conversation;
  const typeMarkers = [
    summaryObject.type,
    summaryObject.kind,
    summaryObject.category,
    summaryObject.leadType,
    summaryObject.requestType,
    conversationObject.type,
    conversationObject.kind,
    conversationObject.category,
    conversationObject.leadType,
    conversationObject.requestType,
  ];
  const category = categoryFrom(typeMarkers, transcript);
  const leadStage = detail.leadStage || asText(conversationObject.leadStage) || asText(summaryObject.leadStage);
  const explicitType = typeMarkers.some((value) => /application|resume|lead|request|заявк|резюм|анкета|обращен/i.test(asText(value)));
  const completedStage = /complete|completed|submitted|qualified|captured|ready|done|заверш|собран|заполн|готов|отправ|принят/i.test(leadStage);

  if (!isRelevantSubmission(fields, category, transcript, explicitType || completedStage)) return null;

  const updatedAt = asText(summaryObject.updatedAt)
    || asText(conversationObject.updatedAt)
    || messages[messages.length - 1]?.createdAt
    || null;

  return {
    id: summary.id,
    category,
    name: fields.name || "Без имени",
    product: fields.product,
    phone: fields.phone,
    email: fields.email,
    additionalInfo: fields.additionalInfo,
    updatedAt,
    messages,
    hasMore: detail.hasMore,
  };
}

async function loadRecords(signal: AbortSignal): Promise<ManagerRecord[]> {
  const conversations = await listManagerConversations(signal);
  const records: ManagerRecord[] = [];
  let cursor = 0;

  const workers = Array.from({ length: Math.min(4, conversations.length) }, async () => {
    while (cursor < conversations.length) {
      const current = conversations[cursor++];
      try {
        const detail = await loadManagerConversation(current.id, signal);
        const record = toManagerRecord(current, detail);
        if (record) records.push(record);
      } catch (error) {
        if (signal.aborted) throw error;
      }
    }
  });

  await Promise.all(workers);
  return records.sort((a, b) => {
    const aTime = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
    const bTime = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
    return bTime - aTime;
  });
}

function formatDate(value: string | null): string {
  if (!value) return "Дата не указана";
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? value : dateFormatter.format(timestamp);
}

function messageAuthor(role: string): string {
  if (role === "assistant") return "Ассистент МТС";
  if (role === "user") return "Клиент";
  return "Сообщение";
}

function normalizeSearchValue(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]/g, "");
}

function getSearchableDateValues(value: string | null): string[] {
  if (!value) return [];

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return [value];

  const date = new Date(timestamp);
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = String(date.getFullYear());
  const shortYear = year.slice(-2);
  const monthName = new Intl.DateTimeFormat("ru-RU", {
    month: "long",
  }).format(date);

  return [
    value,
    formatDate(value),
    `${day}.${month}.${year}`,
    `${day}.${month}.${shortYear}`,
    `${day}/${month}/${year}`,
    `${year}-${month}-${day}`,
    `${day} ${monthName} ${year}`,
    `${day} ${monthName}`,
    `${monthName} ${year}`,
  ];
}

function matchesManagerSearch(record: ManagerRecord, query: string): boolean {
  const normalizedQuery = normalizeSearchValue(query);
  if (!normalizedQuery) return true;

  const searchableValues = [
    record.name,
    record.phone,
    record.email,
    ...getSearchableDateValues(record.updatedAt),
  ];

  const searchableText = searchableValues
    .map(normalizeSearchValue)
    .join(" ");

  return searchableText.includes(normalizedQuery);
}

export default function Manager() {
  const [records, setRecords] = useState<ManagerRecord[]>([]);
  const [storedCandidates, setStoredCandidates] = useState<ManagerRecord[]>(() => readManagerCandidates());
  const [activeTab, setActiveTab] = useState<ManagerTab>("application");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    setError("");

    loadRecords(controller.signal)
      .then((items) => {
        if (controller.signal.aborted) return;
        const resumeCandidates: ManagerCandidateRecord[] = items
          .filter((record) => record.category === "resume" && !record.isDemo)
          .map((record) => ({
            ...record,
            category: "resume" as const,
            source: "assistant" as const,
          }));

        const syncedCandidates = syncManagerCandidates(resumeCandidates);
        setStoredCandidates(syncedCandidates);
        setRecords(items);
        setStatus("ready");
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return;
        setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить обращения.");
        setStatus("error");
      });

    return () => controller.abort();
  }, [refreshKey]);

  useEffect(() => {
    const syncStoredCandidates = (event: StorageEvent) => {
      if (event.key && event.key !== "mts.manager.candidates.v1") return;
      setStoredCandidates(readManagerCandidates());
    };

    window.addEventListener("storage", syncStoredCandidates);
    return () => window.removeEventListener("storage", syncStoredCandidates);
  }, []);

  const tabRecords = useMemo(
    () => [
      ...(activeTab === "resume"
        ? storedCandidates
        : records.filter((record) => record.category === "application")),
      ...DEMO_MANAGER_RECORDS.filter((record) => record.category === activeTab),
    ],
    [records, storedCandidates, activeTab]
  );

  const visibleRecords = useMemo(() => {
    const query = searchQuery.trim();
    if (!query) return tabRecords;

    return tabRecords.filter((record) =>
      matchesManagerSearch(record, query)
    );
  }, [tabRecords, searchQuery]);

  const refresh = useCallback(() => {
    setExpandedId(null);
    setRefreshKey((value) => value + 1);
  }, []);

  const tabLabel = activeTab === "application" ? "заявок" : "резюме";

  return (
    <main className="manager-page">
      <div className="manager-content">
        <header className="manager-page-header">
          <div>
            <p className="manager-eyebrow">ENERGYTOOL</p>
            <h1>Менеджер обращений</h1>
            <p className="manager-page-description">
              Заявки и резюме, собранные ассистентом в диалогах.
            </p>
          </div>
          <button type="button" className="manager-refresh" onClick={refresh} disabled={status === "loading"}>
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
              <path d="M20 7v5h-5M4 17v-5h5M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Обновить</span>
          </button>
        </header>

        <div className="manager-tabs" role="tablist" aria-label="Тип обращений">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "application"}
            className="manager-tab"
            data-active={activeTab === "application"}
            onClick={() => { setActiveTab("application"); setExpandedId(null); }}
          >
            <span>Заявки</span>
            <span className="manager-tab-count">{records.filter((record) => record.category === "application").length + DEMO_MANAGER_RECORDS.filter((record) => record.category === "application").length}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "resume"}
            className="manager-tab"
            data-active={activeTab === "resume"}
            onClick={() => { setActiveTab("resume"); setExpandedId(null); }}
          >
            <span>Резюме</span>
            <span className="manager-tab-count">{storedCandidates.length + DEMO_MANAGER_RECORDS.filter((record) => record.category === "resume").length}</span>
          </button>
        </div>

        <div className="manager-search">
          <div className="manager-search-field">
            <svg
              className="manager-search-icon"
              viewBox="0 0 24 24"
              width="19"
              height="19"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="10.8"
                cy="10.8"
                r="6.8"
                stroke="currentColor"
                strokeWidth="1.7"
              />
              <path
                d="m16 16 4.2 4.2"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
              />
            </svg>
            <input
              className="manager-search-input"
              type="search"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setExpandedId(null);
              }}
              placeholder="Фамилия, телефон, почта или дата"
              aria-label="Поиск по фамилии, телефону, электронной почте или дате"
              autoComplete="off"
              spellCheck={false}
            />
            {searchQuery && (
              <button
                type="button"
                className="manager-search-clear"
                onClick={() => {
                  setSearchQuery("");
                  setExpandedId(null);
                }}
                aria-label="Очистить поиск"
                title="Очистить поиск"
              >
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" aria-hidden="true">
                  <path
                    d="m5 5 10 10M15 5 5 15"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="square"
                  />
                </svg>
              </button>
            )}
          </div>
          <span className="manager-search-count" aria-live="polite">
            {searchQuery.trim()
              ? `Найдено: ${visibleRecords.length}`
              : `Всего: ${tabRecords.length}`}
          </span>
        </div>

        {status === "loading" && (
          <div className="manager-state" role="status">
            <span className="manager-spinner" aria-hidden="true" />
            <span>Загружаем обращения...</span>
          </div>
        )}

        {status === "error" && (
          <div className="manager-state manager-state--error" role="alert">
            <h2>Не удалось загрузить обращения</h2>
            <p>{error}</p>
            <button type="button" className="manager-state-action" onClick={refresh}>Повторить</button>
          </div>
        )}

        {status === "ready" && tabRecords.length === 0 && (
          <div className="manager-state manager-state--empty">
            <div className="manager-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="34" height="34" fill="none">
                <path d="M10 8h28v24H22l-9 8v-8h-3V8Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
                <path d="M17 17h14M17 23h9" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </div>
            <h2>Пока нет {tabLabel}</h2>
            <p>Когда ассистент соберёт данные обращения в диалоге, оно появится здесь.</p>
          </div>
        )}

        {status === "ready" && tabRecords.length > 0 && visibleRecords.length === 0 && (
          <div className="manager-state manager-state--empty">
            <div className="manager-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 48 48" width="34" height="34" fill="none">
                <circle cx="21" cy="21" r="11" stroke="currentColor" strokeWidth="1.7" />
                <path d="m29 29 9 9M16 21h10" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
              </svg>
            </div>
            <h2>Ничего не найдено</h2>
            <p>Попробуйте изменить запрос или очистить строку поиска.</p>
            <button
              type="button"
              className="manager-state-action"
              onClick={() => {
                setSearchQuery("");
                setExpandedId(null);
              }}
            >
              Очистить поиск
            </button>
          </div>
        )}

        {visibleRecords.length > 0 && (
          <section className="manager-record-list" aria-label={activeTab === "application" ? "Список заявок" : "Список резюме"}>
            {visibleRecords.map((record, index) => {
              const isExpanded = expandedId === record.id;
              return (
                <article className="manager-record" key={record.id} data-expanded={isExpanded}>
                  <button
                    type="button"
                    className="manager-record-toggle"
                    aria-expanded={isExpanded}
                    aria-controls={`manager-record-${record.id}`}
                    onClick={() => setExpandedId(isExpanded ? null : record.id)}
                  >
                    <span className="manager-record-index">{String(index + 1).padStart(2, "0")}</span>
                    <span className="manager-record-summary">
                      <span className="manager-record-title">
                        {record.isDemo ? `ДЕМО · ${record.name}` : record.name === "Без имени" ? `${record.category === "resume" ? "Резюме" : "Заявка"} #${record.id.slice(0, 6)}` : record.name}
                      </span>
                      <span className="manager-record-subtitle">
                        {record.product || (record.category === "resume" ? "Резюме кандидата" : "Заявка от клиента")}
                        <span className="manager-record-dot" aria-hidden="true">·</span>
                        {formatDate(record.updatedAt)}
                      </span>
                    </span>
                    <span className="manager-record-contact">
                      {record.phone || record.email || "Контакты не указаны"}
                    </span>
                    <span className="manager-record-chevron" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="20" height="20" fill="none">
                        <path d="m6 9 6 6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="manager-record-details" id={`manager-record-${record.id}`}>
                      <div className="manager-detail-grid">
                        <div className="manager-detail-field">
                          <span>Имя</span>
                          <strong>{record.name === "Без имени" ? "Не указано" : record.name}</strong>
                        </div>
                        <div className="manager-detail-field">
                          <span>{record.category === "resume" ? "Желаемая должность" : "Продукт"}</span>
                          <strong>{record.product || "Не указан"}</strong>
                        </div>
                        <div className="manager-detail-field">
                          <span>Номер телефона</span>
                          <strong>{record.phone || "Не указан"}</strong>
                        </div>
                        <div className="manager-detail-field">
                          <span>Электронная почта</span>
                          <strong>{record.email || "Не указана"}</strong>
                        </div>
                      </div>

                      <div className="manager-detail-description">
                        <h3>Дополнительная информация</h3>
                        <p>{record.additionalInfo || "Отдельное поле с дополнительной информацией не найдено."}</p>
                      </div>

                      <div className="manager-detail-transcript">
                        <h3>Полное описание диалога</h3>
                        {record.hasMore && (
                          <p className="manager-history-note">
                            API сообщает, что в истории есть более ранние сообщения, которые не вошли в текущую выгрузку.
                          </p>
                        )}
                        {record.messages.length > 0 ? (
                          <div className="manager-transcript-list">
                            {record.messages.map((message) => (
                              <div className="manager-transcript-message" key={message.id} data-role={message.role}>
                                <div className="manager-transcript-meta">
                                  <strong>{messageAuthor(message.role)}</strong>
                                  {message.createdAt && <time>{formatDate(message.createdAt)}</time>}
                                </div>
                                <p>{message.text}</p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="manager-transcript-empty">Сообщения в этом диалоге отсутствуют.</p>
                        )}
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </section>
        )}
      </div>
    </main>
  );
}
