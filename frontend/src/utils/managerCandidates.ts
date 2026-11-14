export type ManagerCandidateMessage = {
  id: string;
  role: string;
  text: string;
  createdAt: string | null;
};

export type ManagerCandidateRecord = {
  id: string;
  category: "resume";
  name: string;
  product: string;
  phone: string;
  email: string;
  additionalInfo: string;
  updatedAt: string | null;
  messages: ManagerCandidateMessage[];
  hasMore: boolean;
  isDemo?: boolean;
  source?: "assistant" | "manual";
  resumeUrl?: string;
};

export type CandidateDecisionStatus = "pending" | "approved" | "rejected";

export type CandidateDecision = {
  status: CandidateDecisionStatus;
  reason: string;
  updatedAt: string;
};

export type CandidateDecisions = Record<string, CandidateDecision>;

const CANDIDATES_STORAGE_KEY = "mts.manager.candidates.v1";
const DECISIONS_STORAGE_KEY = "mts.manager.candidate-decisions.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCandidate(value: unknown): value is ManagerCandidateRecord {
  if (!isRecord(value)) return false;

  return (
    typeof value.id === "string" &&
    value.category === "resume" &&
    typeof value.name === "string" &&
    typeof value.product === "string" &&
    typeof value.phone === "string" &&
    typeof value.email === "string" &&
    typeof value.additionalInfo === "string" &&
    Array.isArray(value.messages)
  );
}

function getStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function saveManagerCandidates(
  candidates: ManagerCandidateRecord[]
): boolean {
  const storage = getStorage();
  if (!storage) return false;

  try {
    storage.setItem(CANDIDATES_STORAGE_KEY, JSON.stringify(candidates));
    return true;
  } catch {
    return false;
  }
}

export function readManagerCandidates(): ManagerCandidateRecord[] {
  const storage = getStorage();
  if (!storage) return [];

  try {
    const raw = storage.getItem(CANDIDATES_STORAGE_KEY);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed.filter(isCandidate);
  } catch {
    return [];
  }
}

export function syncManagerCandidates(
  incomingCandidates: ManagerCandidateRecord[]
): ManagerCandidateRecord[] {
  const currentCandidates = readManagerCandidates();
  const candidatesById = new Map<string, ManagerCandidateRecord>();

  for (const candidate of currentCandidates) {
    candidatesById.set(candidate.id, candidate);
  }

  for (const candidate of incomingCandidates) {
    if (!candidate.id || candidate.isDemo) continue;

    const existing = candidatesById.get(candidate.id);

    candidatesById.set(candidate.id, {
      ...existing,
      ...candidate,
      source: "assistant",
    });
  }

  const nextCandidates = Array.from(candidatesById.values()).sort((a, b) => {
    const aTime = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
    const bTime = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
    return bTime - aTime;
  });

  saveManagerCandidates(nextCandidates);

  return nextCandidates;
}

export function readCandidateDecisions(): CandidateDecisions {
  const storage = getStorage();
  if (!storage) return {};

  try {
    const raw = storage.getItem(DECISIONS_STORAGE_KEY);
    if (!raw) return {};

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};

    const result: CandidateDecisions = {};

    for (const [id, value] of Object.entries(parsed)) {
      if (!isRecord(value)) continue;

      const status = value.status;

      if (
        status !== "pending" &&
        status !== "approved" &&
        status !== "rejected"
      ) {
        continue;
      }

      result[id] = {
        status,
        reason: typeof value.reason === "string" ? value.reason : "",
        updatedAt:
          typeof value.updatedAt === "string" ? value.updatedAt : "",
      };
    }

    return result;
  } catch {
    return {};
  }
}

export function saveCandidateDecisions(
  decisions: CandidateDecisions
): boolean {
  const storage = getStorage();
  if (!storage) return false;

  try {
    storage.setItem(DECISIONS_STORAGE_KEY, JSON.stringify(decisions));
    return true;
  } catch {
    return false;
  }
}

export function getCandidateDecision(
  decisions: CandidateDecisions,
  candidateId: string
): CandidateDecision {
  return (
    decisions[candidateId] ?? {
      status: "pending",
      reason: "",
      updatedAt: "",
    }
  );
}