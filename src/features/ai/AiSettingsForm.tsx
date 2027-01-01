import { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import {
  clearAiApiKey,
  DEFAULT_GEMINI_EVALUATION_MODEL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_LOCAL_SCORER_URL,
  getAiConfig,
  setAiConfig,
  subscribeAiConfig,
} from '../../core/ai/aiConfig';
import { Button } from '../../shared/ui/Button';

interface AiSettingsFormProps {
  compact?: boolean;
  onSaved?: () => void;
  errorMessage?: string | null;
}

export function AiSettingsForm({
  compact = false,
  onSaved,
  errorMessage,
}: AiSettingsFormProps) {
  const [config, setConfig] = useState(getAiConfig);
  const [apiKeyInput, setApiKeyInput] = useState(config.apiKey);
  const [modelInput, setModelInput] = useState(config.modelId);
  const [evaluationModelInput, setEvaluationModelInput] = useState(
    config.evaluationModelId,
  );
  const [useLocalScorer, setUseLocalScorer] = useState(config.useLocalScorer);
  const [localScorerUrlInput, setLocalScorerUrlInput] = useState(
    config.localScorerUrl,
  );
  const [showKey, setShowKey] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    return subscribeAiConfig((next) => {
      setConfig(next);
      setUseLocalScorer(next.useLocalScorer);
    });
  }, []);

  useEffect(() => {
    if (!savedNotice) return;
    const t = window.setTimeout(() => setSavedNotice(false), 2000);
    return () => window.clearTimeout(t);
  }, [savedNotice]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const next = setAiConfig({
      apiKey: apiKeyInput,
      modelId: modelInput || DEFAULT_GEMINI_MODEL,
      evaluationModelId: evaluationModelInput || DEFAULT_GEMINI_EVALUATION_MODEL,
      useLocalScorer,
      localScorerUrl: localScorerUrlInput.trim() || DEFAULT_LOCAL_SCORER_URL,
    });
    setApiKeyInput(next.apiKey);
    setModelInput(next.modelId);
    setEvaluationModelInput(next.evaluationModelId);
    setUseLocalScorer(next.useLocalScorer);
    setLocalScorerUrlInput(next.localScorerUrl);
    setSavedNotice(true);
    onSaved?.();
  };

  const handleToggleLocalScorer = () => {
    const next = !useLocalScorer;
    setUseLocalScorer(next);
    setAiConfig({ useLocalScorer: next });
  };

  const handleResetLocalScorerUrl = () => {
    setLocalScorerUrlInput(DEFAULT_LOCAL_SCORER_URL);
  };

  const handleClearKey = () => {
    const next = clearAiApiKey();
    setApiKeyInput(next.apiKey);
    setSavedNotice(false);
  };

  const handleResetModel = () => {
    setModelInput(DEFAULT_GEMINI_MODEL);
  };

  const handleResetEvaluationModel = () => {
    setEvaluationModelInput(DEFAULT_GEMINI_EVALUATION_MODEL);
  };

  const isDirty =
    apiKeyInput.trim() !== config.apiKey ||
    (modelInput.trim() || DEFAULT_GEMINI_MODEL) !== config.modelId ||
    (evaluationModelInput.trim() || DEFAULT_GEMINI_EVALUATION_MODEL) !==
      config.evaluationModelId ||
    useLocalScorer !== config.useLocalScorer ||
    (localScorerUrlInput.trim() || DEFAULT_LOCAL_SCORER_URL) !==
      config.localScorerUrl;

  return (
    <form onSubmit={handleSave} className={compact ? 'space-y-3' : 'space-y-4'}>
      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--rate-slipped)]/30 bg-[var(--rate-slipped-soft)] px-3 py-2 text-xs text-[var(--rate-slipped)]"
        >
          {errorMessage}
        </div>
      )}

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[var(--ink-primary)]">
            Enable local model only
          </div>
          <p className="text-[11px] text-[var(--ink-muted)] truncate">
            Card practice uses the local Modern RP API instead of 2-pass Gemini calls.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={useLocalScorer}
          aria-label="Enable local model only"
          onClick={handleToggleLocalScorer}
          className={`relative inline-flex w-10 h-5 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
            useLocalScorer ? 'bg-[var(--accent-primary)]' : 'bg-[var(--border-subtle)]'
          }`}
        >
          <span
            className={`inline-block w-4 h-4 rounded-full bg-white shadow-sm transition-transform ${
              useLocalScorer ? 'translate-x-5.5' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      <div className={`space-y-1.5 transition-opacity ${useLocalScorer ? 'opacity-100' : 'opacity-60'}`}>
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={compact ? 'profile-local-scorer-url' : 'modal-local-scorer-url'}
            className="text-xs font-semibold text-[var(--ink-primary)]"
          >
            Local Scorer URL
          </label>
          {localScorerUrlInput.trim() !== DEFAULT_LOCAL_SCORER_URL && (
            <button
              type="button"
              onClick={handleResetLocalScorerUrl}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" /> Reset to {DEFAULT_LOCAL_SCORER_URL}
            </button>
          )}
        </div>
        <input
          id={compact ? 'profile-local-scorer-url' : 'modal-local-scorer-url'}
          type="text"
          value={localScorerUrlInput}
          onChange={(e) => setLocalScorerUrlInput(e.target.value)}
          placeholder={DEFAULT_LOCAL_SCORER_URL}
          spellCheck={false}
          className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-mono text-[var(--ink-primary)]"
        />
      </div>

      <div className={`space-y-3 transition-opacity ${useLocalScorer ? 'opacity-65' : 'opacity-100'}`}>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={compact ? 'profile-gemini-api-key' : 'modal-gemini-api-key'}
              className="text-xs font-semibold text-[var(--ink-primary)]"
            >
              Gemini API Key
            </label>
            <span className="text-[11px] text-[var(--ink-muted)] truncate">
              {useLocalScorer
                ? 'Not used in card practice while local mode is on'
                : config.keySource === 'local'
                  ? 'Saved in browser'
                  : config.keySource === 'env'
                    ? 'Loaded from .env'
                    : 'Not set'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <input
                id={compact ? 'profile-gemini-api-key' : 'modal-gemini-api-key'}
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="AIza..."
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] pl-3 pr-9 py-2 text-xs font-mono text-[var(--ink-primary)]"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-pointer"
              >
                {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>

            {config.keySource === 'local' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleClearKey}
                title="Remove stored API key"
                aria-label="Remove stored API key"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={compact ? 'profile-gemini-model-id' : 'modal-gemini-model-id'}
              className="text-xs font-semibold text-[var(--ink-primary)]"
            >
              Model ID
            </label>
            {modelInput.trim() !== DEFAULT_GEMINI_MODEL && (
              <button
                type="button"
                onClick={handleResetModel}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset to {DEFAULT_GEMINI_MODEL}
              </button>
            )}
          </div>
          <input
            id={compact ? 'profile-gemini-model-id' : 'modal-gemini-model-id'}
            type="text"
            value={modelInput}
            onChange={(e) => setModelInput(e.target.value)}
            placeholder={DEFAULT_GEMINI_MODEL}
            spellCheck={false}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-mono text-[var(--ink-primary)]"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={compact ? 'profile-gemini-evaluation-model-id' : 'modal-gemini-evaluation-model-id'}
              className="text-xs font-semibold text-[var(--ink-primary)]"
            >
              Evaluation Model ID
            </label>
            {evaluationModelInput.trim() !== DEFAULT_GEMINI_EVALUATION_MODEL && (
              <button
                type="button"
                onClick={handleResetEvaluationModel}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" /> Reset to {DEFAULT_GEMINI_EVALUATION_MODEL}
              </button>
            )}
          </div>
          <input
            id={compact ? 'profile-gemini-evaluation-model-id' : 'modal-gemini-evaluation-model-id'}
            type="text"
            value={evaluationModelInput}
            onChange={(e) => setEvaluationModelInput(e.target.value)}
            placeholder={DEFAULT_GEMINI_EVALUATION_MODEL}
            spellCheck={false}
            className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-mono text-[var(--ink-primary)]"
          />
        </div>
      </div>

      <p className="text-[11px] leading-relaxed text-[var(--ink-muted)]">
        Stored locally in this browser only — never synced to Firebase or baked into the app.
      </p>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--rate-clean)]">
          {savedNotice && (
            <>
              <Check className="w-3.5 h-3.5" /> Saved
            </>
          )}
        </span>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!isDirty && !errorMessage && savedNotice}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Save AI Settings
        </Button>
      </div>
    </form>
  );
}
