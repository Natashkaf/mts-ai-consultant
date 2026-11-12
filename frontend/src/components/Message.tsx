import { memo } from "react";
import DebugPanel from "./DebugPanel";
import { t } from "../utils/strings";
import type { ChatMessage } from "../types/types";

interface MessageProps {
  message: ChatMessage;
  debug: boolean;
}

const Message = memo(function Message({ message, debug }: MessageProps) {
  const showDebug = debug && message.role === "assistant" && !message.streaming;
  return (
    <div className={`assistant-message assistant-message--${message.role}`}>
      <div className="assistant-message-content">
        <span className="assistant-message-author">{message.role === "user" ? t.you : t.assistant}</span>
        <div className="assistant-message-bubble">{message.text}</div>
        {showDebug && (message.meta ? <DebugPanel meta={message.meta} /> : <p className="assistant-debug-empty">{t.debugUnavailable}</p>)}
      </div>
    </div>
  );
});

export default Message;
