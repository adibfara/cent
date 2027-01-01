export const GEMINI_API_KEY_STORAGE_KEY = 'ssb-studio:gemini-api-key';
export const GEMINI_MODEL_ID_STORAGE_KEY = 'ssb-studio:gemini-model-id';
export const GEMINI_EVALUATION_MODEL_ID_STORAGE_KEY = 'ssb-studio:gemini-evaluation-model-id';
export const LOCAL_SCORER_ENABLED_STORAGE_KEY = 'ssb-studio:local-scorer-enabled';
export const LOCAL_SCORER_URL_STORAGE_KEY = 'ssb-studio:local-scorer-url';
export const DEFAULT_GEMINI_MODEL = 'gemini-flash-latest';
export const DEFAULT_GEMINI_EVALUATION_MODEL = 'gemini-helium';
export const DEFAULT_GEMINI_TRANSCRIPTION_MODEL = 'gemini-flash-lite-latest';
export const DEFAULT_LOCAL_SCORER_URL = 'http://127.0.0.1:8000';

export interface AiConfig {
  apiKey: string;
  modelId: string;
  evaluationModelId: string;
  keySource: 'local' | 'env' | 'none';
  modelSource: 'local' | 'env' | 'default';
  evaluationModelSource: 'local' | 'env' | 'default';
  useLocalScorer: boolean;
  localScorerUrl: string;
  localScorerUrlSource: 'local' | 'env' | 'default';
}

type AiConfigListener = (config: AiConfig) => void;
const listeners = new Set<AiConfigListener>();

function safeGetItem(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore storage errors
  }
}

function safeRemoveItem(key: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}

function readEnv(
  key:
    | 'VITE_GEMINI_API_KEY'
    | 'VITE_GEMINI_MODEL'
    | 'VITE_GEMINI_EVALUATION_MODEL'
    | 'VITE_GEMINI_TRANSCRIPTION_MODEL'
    | 'VITE_LOCAL_SCORER_URL',
): string {
  const val = import.meta.env?.[key];
  return typeof val === 'string' ? val.trim() : '';
}

export function getAiConfig(): AiConfig {
  const storedKey = safeGetItem(GEMINI_API_KEY_STORAGE_KEY)?.trim() ?? '';
  const envKey = readEnv('VITE_GEMINI_API_KEY');
  const apiKey = storedKey || envKey;
  const keySource: AiConfig['keySource'] = storedKey ? 'local' : envKey ? 'env' : 'none';

  const storedModel = safeGetItem(GEMINI_MODEL_ID_STORAGE_KEY)?.trim() ?? '';
  const envModel = readEnv('VITE_GEMINI_MODEL');
  const modelId = storedModel || envModel || DEFAULT_GEMINI_MODEL;
  const modelSource: AiConfig['modelSource'] = storedModel
    ? 'local'
    : envModel
      ? 'env'
      : 'default';

  const storedEvaluationModel =
    safeGetItem(GEMINI_EVALUATION_MODEL_ID_STORAGE_KEY)?.trim() ?? '';
  const envEvaluationModel = readEnv('VITE_GEMINI_EVALUATION_MODEL');
  const evaluationModelId =
    storedEvaluationModel || envEvaluationModel || DEFAULT_GEMINI_EVALUATION_MODEL;
  const evaluationModelSource: AiConfig['evaluationModelSource'] = storedEvaluationModel
    ? 'local'
    : envEvaluationModel
      ? 'env'
      : 'default';

  const useLocalScorer = safeGetItem(LOCAL_SCORER_ENABLED_STORAGE_KEY) === 'true';
  const storedLocalUrl = safeGetItem(LOCAL_SCORER_URL_STORAGE_KEY)?.trim() ?? '';
  const envLocalUrl = readEnv('VITE_LOCAL_SCORER_URL');
  const localScorerUrl = storedLocalUrl || envLocalUrl || DEFAULT_LOCAL_SCORER_URL;
  const localScorerUrlSource: AiConfig['localScorerUrlSource'] = storedLocalUrl
    ? 'local'
    : envLocalUrl
      ? 'env'
      : 'default';

  return {
    apiKey,
    modelId,
    evaluationModelId,
    keySource,
    modelSource,
    evaluationModelSource,
    useLocalScorer,
    localScorerUrl,
    localScorerUrlSource,
  };
}

export function hasAiApiKey(): boolean {
  return Boolean(getAiConfig().apiKey);
}

export function getTranscriptionModelId(): string {
  return readEnv('VITE_GEMINI_TRANSCRIPTION_MODEL') || DEFAULT_GEMINI_TRANSCRIPTION_MODEL;
}

function notify(): void {
  const snapshot = getAiConfig();
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // ignore subscriber errors
    }
  }
}

export function setAiConfig(update: {
  apiKey?: string;
  modelId?: string;
  evaluationModelId?: string;
  useLocalScorer?: boolean;
  localScorerUrl?: string;
}): AiConfig {
  if (update.apiKey !== undefined) {
    const trimmed = update.apiKey.trim();
    if (trimmed) {
      safeSetItem(GEMINI_API_KEY_STORAGE_KEY, trimmed);
    } else {
      safeRemoveItem(GEMINI_API_KEY_STORAGE_KEY);
    }
  }

  if (update.modelId !== undefined) {
    const trimmed = update.modelId.trim();
    if (trimmed && trimmed !== DEFAULT_GEMINI_MODEL) {
      safeSetItem(GEMINI_MODEL_ID_STORAGE_KEY, trimmed);
    } else {
      safeRemoveItem(GEMINI_MODEL_ID_STORAGE_KEY);
    }
  }

  if (update.evaluationModelId !== undefined) {
    const trimmed = update.evaluationModelId.trim();
    if (trimmed && trimmed !== DEFAULT_GEMINI_EVALUATION_MODEL) {
      safeSetItem(GEMINI_EVALUATION_MODEL_ID_STORAGE_KEY, trimmed);
    } else {
      safeRemoveItem(GEMINI_EVALUATION_MODEL_ID_STORAGE_KEY);
    }
  }

  if (update.useLocalScorer !== undefined) {
    if (update.useLocalScorer) {
      safeSetItem(LOCAL_SCORER_ENABLED_STORAGE_KEY, 'true');
    } else {
      safeRemoveItem(LOCAL_SCORER_ENABLED_STORAGE_KEY);
    }
  }

  if (update.localScorerUrl !== undefined) {
    const trimmed = update.localScorerUrl.trim().replace(/\/+$/, '');
    if (trimmed && trimmed !== DEFAULT_LOCAL_SCORER_URL) {
      safeSetItem(LOCAL_SCORER_URL_STORAGE_KEY, trimmed);
    } else {
      safeRemoveItem(LOCAL_SCORER_URL_STORAGE_KEY);
    }
  }

  notify();
  return getAiConfig();
}

export function clearAiApiKey(): AiConfig {
  safeRemoveItem(GEMINI_API_KEY_STORAGE_KEY);
  notify();
  return getAiConfig();
}

export function subscribeAiConfig(listener: AiConfigListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
