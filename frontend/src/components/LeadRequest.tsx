import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError, createLead } from "../services/api";

interface LeadRequestProps {
  conversationId: string;
  onCancel: () => void;
  onSent: (phone: string) => void;
}

type SubmitState = "idle" | "sending" | "error";

function describeError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 409) return "Заявка по этому диалогу уже передана менеджеру.";
    if (error.status === 422) return error.message.startsWith("HTTP") ? "Проверьте ФИО, телефон и название компании." : error.message;
    if (error.status === 503) return error.message.startsWith("HTTP") ? "Сервис временно недоступен. Заявка не отправлена, попробуйте ещё раз." : error.message;
    if (error.status === 0) return "Нет связи с сервером. Заявка не отправлена, проверьте подключение и попробуйте ещё раз.";
    if (error.code === "invalid_response") return "Сервер не подтвердил получение заявки. Попробуйте отправить её ещё раз.";
  }
  return "Не удалось отправить заявку. Попробуйте ещё раз.";
}

function phoneLooksValid(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15;
}

export default function LeadRequest({ conversationId, onCancel, onSent }: LeadRequestProps) {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [company, setCompany] = useState("");
  const [state, setState] = useState<SubmitState>("idle");
  const [message, setMessage] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    nameRef.current?.focus({ preventScroll: true });
    return () => controllerRef.current?.abort();
  }, []);

  const sending = state === "sending";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending) return;

    if (fullName.trim().length < 2 || !company.trim()) {
      setState("error");
      setMessage("Укажите ФИО и название компании.");
      return;
    }
    if (!phoneLooksValid(phone)) {
      setState("error");
      setMessage("Укажите телефон полностью, например +7 900 123-45-67.");
      return;
    }

    const controller = new AbortController();
    controllerRef.current = controller;
    setState("sending");
    setMessage("");

    try {
      const lead = await createLead(
        { session_id: conversationId, full_name: fullName.trim(), phone: phone.trim(), company: company.trim() },
        controller.signal
      );
      if (controller.signal.aborted) return;
      onSent(lead.phone);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error("[ENERGYTOOL] lead submission failed", error);
      if (error instanceof ApiError && error.status === 409) {
        onSent("");
        return;
      }
      setState("error");
      setMessage(describeError(error));
    }
  };

  return (
    <form className="assistant-lead" onSubmit={handleSubmit} aria-labelledby="assistant-lead-title" aria-busy={sending}>
      <div className="assistant-lead-head">
        <h2 id="assistant-lead-title" className="assistant-lead-title">Заявка менеджеру</h2>
        <p className="assistant-lead-text">
          Менеджер МТС EnergyTool получит ваши контакты и краткое резюме этого диалога.
        </p>
      </div>

      <label className="assistant-lead-field">
        <span>ФИО</span>
        <input
          ref={nameRef}
          type="text"
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
          autoComplete="name"
          maxLength={120}
          disabled={sending}
          required
        />
      </label>

      <label className="assistant-lead-field">
        <span>Телефон</span>
        <input
          type="tel"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
          autoComplete="tel"
          inputMode="tel"
          placeholder="+7 900 123-45-67"
          maxLength={32}
          disabled={sending}
          required
        />
      </label>

      <label className="assistant-lead-field">
        <span>Компания</span>
        <input
          type="text"
          value={company}
          onChange={(event) => setCompany(event.target.value)}
          autoComplete="organization"
          maxLength={160}
          disabled={sending}
          required
        />
      </label>

      {sending && (
        <p className="assistant-lead-status" role="status">
          Готовим резюме диалога и отправляем заявку…
        </p>
      )}

      {state === "error" && message && (
        <p className="assistant-lead-error" role="alert">
          {message}
        </p>
      )}

      <div className="assistant-lead-actions">
        <button type="submit" className="assistant-lead-submit" disabled={sending}>
          {sending ? "Отправляем…" : "Отправить заявку"}
        </button>
        <button type="button" className="assistant-lead-cancel" onClick={onCancel} disabled={sending}>
          Отмена
        </button>
      </div>
    </form>
  );
}
