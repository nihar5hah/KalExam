"use client";

import { useId } from "react";

import type { ModelType, CustomProviderConfig } from "@/lib/ai/types";

type ModelSwitcherProps = {
  modelType: ModelType;
  customConfig: CustomProviderConfig;
  onModelTypeChange: (modelType: ModelType) => void;
  onCustomConfigChange: (config: CustomProviderConfig) => void;
  customOnly?: boolean;
};

const fields = [
  ["baseUrl", "Base URL", "https://openrouter.ai/api/v1", "url"],
  ["modelName", "Model name", "openai/gpt-4o-mini", "text"],
  ["apiKey", "API key", "Enter your provider key", "password"],
] as const;

export function ModelSwitcher({
  modelType, customConfig, onModelTypeChange, onCustomConfigChange, customOnly,
}: ModelSwitcherProps): React.JSX.Element {
  const id = useId();
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="mb-2 text-sm font-medium">{customOnly ? "Custom model" : "AI provider"}</legend>
      {!customOnly && (
        <div className="flex rounded-xl border border-white/10 bg-black/30 p-1">
          {(["gemini", "custom"] as const).map((model) => (
            <button key={model} type="button" aria-pressed={model === modelType}
              onClick={() => onModelTypeChange(model)}
              className="min-h-10 flex-1 rounded-lg px-2 text-sm font-medium text-neutral-400 hover:text-white aria-pressed:bg-orange-400/15 aria-pressed:text-orange-300">
              {model === "gemini" ? "Gemini" : "Custom model"}
            </button>
          ))}
        </div>
      )}
      {(customOnly || modelType === "custom") && (
        <div className="space-y-3">
          {fields.map(([key, label, placeholder, type]) => (
            <div key={key}>
              <label htmlFor={id + key} className="mb-1.5 block text-sm text-neutral-300">{label}</label>
              <input id={id + key} type={type} autoComplete="off" spellCheck={false} required
                value={customConfig[key]} placeholder={placeholder}
                onChange={(event) => onCustomConfigChange({ ...customConfig, [key]: event.target.value })}
                className="h-11 w-full rounded-xl border border-white/15 bg-black/30 px-3 text-sm text-white focus:border-orange-400" />
            </div>
          ))}
          <p className="text-xs leading-relaxed text-neutral-400">Use a public HTTPS endpoint you trust. Your provider receives study content. Re-enter your key after reloading.</p>
        </div>
      )}
    </fieldset>
  );
}
