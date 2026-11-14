
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  listManagerConversations,
  loadManagerConversation,
  type ManagerConversationDetail,
  type ManagerConversationSummary,
} from "../services/api";
import "../styles/Manager.css";

type ManagerMessage = {
  id: string;
  role: string;
  text: string;
};

type ManagerRecord = {
  id: string;
  name: string;
  phone: string;
  summary: string;
};

const FIELD_ALIASES: Record<string, string[]> = {
  name: [
    "name",
    "fullname",
    "clientname",
    "customername",
    "customerfullname",
    "leadname",
    "contactname",
    "fio",
    "фио",
    "имя",
    "имяклиента",
    "контактноелицо",
  ],
  phone: [
    "phone",
    "phonenumber",
    "mobile",
    "телефон",
    "номер телефона",
    "номер телефона клиента",
  ],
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

function readStructuredFields(
  value: unknown,
  result: Record<string, string>,
  depth = 0
) {
  if (depth > 5) return;

  const object = asObject(value);
  if (!object) return;

  for (const [key, rawValue] of Object.entries(object)) {
    const normalized = normalizedKey(key);

    for (const [field, aliases] of Object.entries(FIELD_ALIASES)) {
      if (
        !result[field] &&
        aliases.some((alias) => normalized === normalizedKey(alias))
      ) {
        const text = asText(rawValue);
        if (text) result[field] = text;
      }
    }

    if (asObject(rawValue)) {
      readStructuredFields(rawValue, result, depth + 1);
    }
  }
}

function readLabeledValue(text: string, labels: string[]): string {
  const escaped = labels.map((label) =>
    label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  );

  const expression = new RegExp(
    `^\\s*(?:[-*•]\\s*)?(?:${escaped.join("|")})\\s*[:：–—-]\\s*(.+?)\\s*$`,
    "im"
  );

  return expression.exec(text)?.[1]?.trim() ?? "";
}

function extractSummary(
  messages: ManagerMessage[],
  summaryObject: Record<string, unknown>,
  conversationObject: Record<string, unknown>,
  fields: Record<string, string>
): string {
  const existingSummary =
    asText(summaryObject.summary) ||
    asText(summaryObject.shortSummary) ||
    asText(summaryObject.conversationSummary) ||
    asText(conversationObject.summary) ||
    asText(conversationObject.shortSummary) ||
    asText(conversationObject.conversationSummary);

  if (existingSummary) {
    return existingSummary.slice(0, 500);
  }

  const userMessages = messages
    .filter((message) => message.role === "user")
    .map((message) => {
      let text = message.text;

      if (fields.name) {
        text = text.replace(
          new RegExp(
            fields.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            "gi"
          ),
          ""
        );
      }

      text = text
        .replace(
          /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
          ""
        )
        .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, "")
        .replace(
          /(?:фио|полное имя|имя клиента|имя|телефон|номер телефона)\s*[:：–—-]/gi,
          ""
        )
        .replace(/\s+/g, " ")
        .replace(/^[\s,;:.—-]+|[\s,;:.—-]+$/g, "")
        .trim();

      return text;
    })
    .filter((text) => text.length >= 8);

  const uniqueMessages = [...new Set(userMessages)];

  if (uniqueMessages.length === 0) {
    return "Краткое резюме разговора пока не сформировано.";
  }

  return uniqueMessages.slice(0, 4).join(" ").slice(0, 500);
}

function isRelevantSubmission(
  fields: Record<string, string>,
  text: string,
  hasSubmissionMarker: boolean
): boolean {
  if (fields.phone || fields.name) return true;
  if (hasSubmissionMarker) return true;

  return /заявк|оформить|оставить контакт|контактные данные|финансирован|продукт|заказ|обращени|резюм|кандидат|соискател|ваканси|resume|cv\b/i.test(
    text
  );
}

function toManagerRecord(
  summary: ManagerConversationSummary,
  detail: ManagerConversationDetail
): ManagerRecord | null {
  const messages: ManagerMessage[] = detail.messages
    .map((message, index) => ({
      id: asText(message.id) || `${summary.id}-${index}`,
      role: asText(message.role) || "message",
      text: asText(message.content) || asText(message.text),
    }))
    .filter((message) => message.text.length > 0);

  const transcript = messages.map((message) => message.text).join("\n\n");

  const fields: Record<string, string> = {
    name: "",
    phone: "",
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

  fields.name ||= readLabeledValue(transcript, [
    "ФИО",
    "Полное имя",
    "Имя клиента",
    "Имя",
    "Name",
    "Full name",
  ]);

  fields.phone ||= readLabeledValue(transcript, [
    "Телефон",
    "Номер телефона",
    "Phone",
    "Phone number",
  ]);

  if (!fields.phone) {
    fields.phone =
      transcript.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0]?.trim() ?? "";
  }

  const summaryObject = summary as Record<string, unknown>;
  const conversationObject = detail.conversation as Record<string, unknown>;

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

  const leadStage =
    detail.leadStage ||
    asText(conversationObject.leadStage) ||
    asText(summaryObject.leadStage);

  const hasSubmissionMarker =
    typeMarkers.some((value) =>
      /application|resume|lead|request|заявк|резюм|анкета|обращен/i.test(
        asText(value)
      )
    ) ||
    /complete|completed|submitted|qualified|captured|ready|done|заверш|собран|заполн|готов|отправ|принят/i.test(
      leadStage
    );

  
  /*
  if (!isRelevantSubmission(fields, transcript, hasSubmissionMarker)) {
    return null;
  }*/

  return {
    id: summary.id,
    name: fields.name || "Без имени",
    phone: fields.phone,
    summary: extractSummary(
      messages,
      summaryObject,
      conversationObject,
      fields
    ),
  };
}

async function loadRecords(signal: AbortSignal): Promise<ManagerRecord[]> {
  const conversations = await listManagerConversations(signal);
  const records: ManagerRecord[] = [];

  let cursor = 0;

  const workers = Array.from(
    { length: Math.min(4, conversations.length) },
    async () => {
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
    }
  );

  await Promise.all(workers);

  return records;
}

function normalizeSearchValue(value: string): string {
  return value
    .toLocaleLowerCase("ru-RU")
    .replace(/ё/g, "е")
    .replace(/[^a-zа-я0-9]/g, "");
}

function matchesManagerSearch(
  record: ManagerRecord,
  query: string
): boolean {
  const normalizedQuery = normalizeSearchValue(query);

  if (!normalizedQuery) return true;

  return [
    record.id,
    record.name,
    record.phone,
    record.summary,
  ].some((value) =>
    normalizeSearchValue(value).includes(normalizedQuery)
  );
}

export default function Manager() {
  const [records, setRecords] = useState<ManagerRecord[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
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

        setRecords(items);
        setStatus("ready");
      })
      .catch((loadError: unknown) => {
        if (controller.signal.aborted) return;

        setError(
          loadError instanceof Error
            ? loadError.message
            : "Не удалось загрузить обращения."
        );

        setStatus("error");
      });

    return () => controller.abort();
  }, [refreshKey]);

  const visibleRecords = useMemo(() => {
    const query = searchQuery.trim();

    if (!query) return records;

    return records.filter((record) =>
      matchesManagerSearch(record, query)
    );
  }, [records, searchQuery]);

  const refresh = useCallback(() => {
    setExpandedId(null);
    setRefreshKey((value) => value + 1);
  }, []);

  return (
    <main className="manager-page">
      <div className="manager-content">
        <header className="manager-page-header">
          <div>
            <p className="manager-eyebrow">ENERGYTOOL</p>
            <h1>Менеджер обращений</h1>
            <p className="manager-page-description">
              Контактные данные клиентов и краткое резюме диалогов.
            </p>
          </div>

          <button
            type="button"
            className="manager-refresh"
            onClick={refresh}
            disabled={status === "loading"}
          >
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M20 7v5h-5M4 17v-5h5M5.6 9a7 7 0 0 1 11.8-2L20 12M4 12l2.6 5a7 7 0 0 0 11.8-2"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <span>Обновить</span>
          </button>
        </header>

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
              placeholder="ФИО, телефон, ID или содержание разговора"
              aria-label="Поиск по ФИО, телефону, ID или содержанию разговора"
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
                <svg
                  viewBox="0 0 20 20"
                  width="16"
                  height="16"
                  fill="none"
                  aria-hidden="true"
                >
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
              : `Всего: ${records.length}`}
          </span>
        </div>

        {status === "loading" && (
          <div className="manager-state" role="status">
            <span className="manager-spinner" aria-hidden="true" />
            <span>Загружаем обращения...</span>
          </div>
        )}

        {status === "error" && (
          <div
            className="manager-state manager-state--error"
            role="alert"
          >
            <h2>Не удалось загрузить обращения</h2>
            <p>{error}</p>

            <button
              type="button"
              className="manager-state-action"
              onClick={refresh}
            >
              Повторить
            </button>
          </div>
        )}

        {status === "ready" && records.length === 0 && (
          <div className="manager-state manager-state--empty">
            <div className="manager-empty-icon" aria-hidden="true">
              <svg
                viewBox="0 0 48 48"
                width="34"
                height="34"
                fill="none"
              >
                <path
                  d="M10 8h28v24H22l-9 8v-8h-3V8Z"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                />
                <path
                  d="M17 17h14M17 23h9"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            <h2>Пока нет обращений</h2>
            <p>
              Когда ассистент соберёт контактные данные клиента,
              обращение появится здесь.
            </p>
          </div>
        )}

        {status === "ready" &&
          records.length > 0 &&
          visibleRecords.length === 0 && (
            <div className="manager-state manager-state--empty">
              <div className="manager-empty-icon" aria-hidden="true">
                <svg
                  viewBox="0 0 48 48"
                  width="34"
                  height="34"
                  fill="none"
                >
                  <circle
                    cx="21"
                    cy="21"
                    r="11"
                    stroke="currentColor"
                    strokeWidth="1.7"
                  />
                  <path
                    d="m29 29 9 9M16 21h10"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                  />
                </svg>
              </div>

              <h2>Ничего не найдено</h2>
              <p>
                Попробуйте изменить запрос или очистить строку поиска.
              </p>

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
          <section
            className="manager-record-list"
            aria-label="Список обращений"
          >
            {visibleRecords.map((record, index) => {
              const isExpanded = expandedId === record.id;

              return (
                <article
                  className="manager-record"
                  key={record.id}
                  data-expanded={isExpanded}
                >
                  <button
                    type="button"
                    className="manager-record-toggle"
                    aria-expanded={isExpanded}
                    aria-controls={`manager-record-${record.id}`}
                    onClick={() =>
                      setExpandedId(isExpanded ? null : record.id)
                    }
                  >
                    <span className="manager-record-index">
                      {String(index + 1).padStart(2, "0")}
                    </span>

                    <span className="manager-record-summary">
                      <span className="manager-record-title">
                        {record.name}
                      </span>

                      <span className="manager-record-subtitle">
                        ID: {record.id}
                      </span>
                    </span>

                    <span className="manager-record-contact">
                      {record.phone || "Телефон не указан"}
                    </span>

                    <span
                      className="manager-record-chevron"
                      aria-hidden="true"
                    >
                      <svg
                        viewBox="0 0 24 24"
                        width="20"
                        height="20"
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

                  {isExpanded && (
                    <div
                      className="manager-record-details"
                      id={`manager-record-${record.id}`}
                    >
                      <div className="manager-detail-grid">
                        <div className="manager-detail-field">
                          <span>ФИО</span>
                          <strong>{record.name}</strong>
                        </div>

                        <div className="manager-detail-field">
                          <span>Номер телефона</span>
                          <strong>
                            {record.phone || "Не указан"}
                          </strong>
                        </div>

                        <div className="manager-detail-field">
                          <span>Уникальный ID</span>
                          <strong>{record.id}</strong>
                        </div>
                      </div>

                      <div className="manager-detail-description">
                        <h3>Краткое резюме разговора</h3>
                        <p>{record.summary}</p>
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
