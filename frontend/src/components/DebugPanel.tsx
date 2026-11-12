import { t } from "../utils/strings";
import type { MessageMeta } from "../types/types";

function formatMs(value: number): string {
  if (value < 10) return `${value.toFixed(1)} ms`;
  if (value < 1000) return `${Math.round(value)} ms`;
  return `${(value / 1000).toFixed(2)} s`;
}

const measured = (value: number | null) => (value === null ? t.debugNotMeasured : formatMs(value));

export default function DebugPanel({ meta }: { meta: MessageMeta }) {
  const { timings, retrieval, sources, context } = meta;
  return (
    <details className="assistant-debug">
      <summary>{t.debugSummary(formatMs(timings.totalMs), sources.length)}</summary>
      <div className="assistant-debug-body">
        <dl className="assistant-debug-grid">
          <dt>{t.debugTotal}</dt>
          <dd>{formatMs(timings.totalMs)}</dd>
          <dt>{t.debugRetrieval}</dt>
          <dd>
            {measured(timings.retrievalMs)}
            {retrieval.performed && retrieval.cached ? ` (${t.debugCached})` : ""}
          </dd>
          <dt>{t.debugContext}</dt>
          <dd>{measured(timings.contextMs)}</dd>
          <dt>{t.debugFirstToken}</dt>
          <dd>{measured(timings.firstTokenMs)}</dd>
          <dt>{t.debugGeneration}</dt>
          <dd>{measured(timings.generationMs)}</dd>
          <dt>{t.debugProvider}</dt>
          <dd>{meta.provider}</dd>
        </dl>

        <h3>{t.debugSources}</h3>
        {sources.length === 0 ? (
          <p className="assistant-debug-empty">{t.debugNoSources}</p>
        ) : (
          <ol className="assistant-debug-sources">
            {sources.map((s) => (
              <li key={s.chunkId}>
                <strong>{s.docTitle}</strong> › {s.section}
                <span className="assistant-debug-id">
                  {s.docId} · {s.chunkId} · {t.debugScore} {s.score}
                </span>
                <q>{s.excerpt}</q>
              </li>
            ))}
          </ol>
        )}

        {context && (
          <p className="assistant-debug-line">
            <strong>{t.debugContextInfo}:</strong> {t.debugContextLine(context.recentMessages, context.summaryChars, context.earlierRelevantIds.length, context.gapMessages)}
          </p>
        )}
        {meta.note && <p className="assistant-debug-line">{meta.note}</p>}
      </div>
    </details>
  );
}
