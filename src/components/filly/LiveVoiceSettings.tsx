import { Loader2 } from "lucide-react";
import { useState } from "react";

import { GEMINI_VOICES, GPT_VOICES, capitalize } from "@/lib/agent/voices";

import { Switch } from "@/components/ui/switch";

import { useFillyPreference } from "@/hooks/useFillyPreference";
import { useTranslation } from "@/hooks/useTranslation";

interface ToggleSectionProps {
  title: string;
  description: string;
  checked: boolean;
  onLabel: string;
  offLabel: string;
  onNote: string;
  offNote: string;
  disabled: boolean;
  saving: boolean;
  error: string | null;
  onChange: (checked: boolean) => void;
}

function ToggleSection({
  title,
  description,
  checked,
  onLabel,
  offLabel,
  onNote,
  offNote,
  disabled,
  saving,
  error,
  onChange,
}: ToggleSectionProps) {
  return (
    <section className="mt-6 flex flex-col gap-5 sm:flex-row">
      <div className="sm:w-1/4">
        <div className="my-1 text-sm leading-5">
          <p className="mb-2 font-semibold">{title}</p>
          <p className="text-secondary-600">{description}</p>
        </div>
      </div>
      <div className="sm:w-3/4">
        <div className="flex h-full items-center rounded-lg bg-white px-4 py-5 shadow-sm sm:px-6">
          <div className="flex w-full items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-gray-900">
                {checked ? onLabel : offLabel}
              </p>
              <p className="mt-0.5 text-xs text-gray-500">
                {checked ? onNote : offNote}
              </p>
              {error && (
                <p role="alert" className="mt-1 text-xs text-red-500">
                  {error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {saving && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />
              )}
              <Switch
                checked={checked}
                disabled={disabled}
                onCheckedChange={onChange}
                aria-label={title}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default function LiveVoiceSettings() {
  const { t } = useTranslation();
  const pref = useFillyPreference();
  const [error, setError] = useState<string | null>(null);

  const save = async (change: () => Promise<void>) => {
    setError(null);
    try {
      await change();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failed"));
    }
  };

  const disabled = pref.isLoading || pref.isSaving || !!pref.error;
  const shownError = error || pref.error;

  return (
    <>
      <ToggleSection
        title={t("live_voice")}
        description={t("live_voice_description")}
        checked={pref.liveEnabled}
        onLabel={t("live_voice_on")}
        offLabel={t("live_voice_off")}
        onNote={t("live_voice_on_note")}
        offNote={t("live_voice_off_note")}
        disabled={disabled}
        saving={pref.isSaving}
        error={shownError}
        onChange={(checked) => void save(() => pref.setLiveEnabled(checked))}
      />
      <ToggleSection
        title={t("spoken_replies")}
        description={t("spoken_replies_description")}
        checked={pref.speakEnabled}
        onLabel={t("spoken_replies_on")}
        offLabel={t("spoken_replies_off")}
        onNote={t("spoken_replies_on_note")}
        offNote={t("spoken_replies_off_note")}
        disabled={disabled || !pref.liveEnabled}
        saving={pref.isSaving}
        error={null}
        onChange={(checked) => void save(() => pref.setSpeakEnabled(checked))}
      />
      <section className="mt-6 flex flex-col gap-5 sm:flex-row">
        <div className="sm:w-1/4">
          <div className="my-1 text-sm leading-5">
            <p className="mb-2 font-semibold">{t("voice")}</p>
            <p className="text-secondary-600">{t("voice_description")}</p>
          </div>
        </div>
        <div className="sm:w-3/4">
          <div className="flex h-full items-center rounded-lg bg-white px-4 py-5 shadow-sm sm:px-6">
            <select
              aria-label={t("voice")}
              value={pref.voice}
              disabled={disabled || !pref.liveEnabled || !pref.speakEnabled}
              onChange={(event) =>
                void save(() => pref.setVoice(event.target.value))
              }
              className="h-9 w-full max-w-xs rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 disabled:opacity-50"
            >
              <option value="">{t("voice_default")}</option>
              <optgroup label={t("voice_group_gpt")}>
                {GPT_VOICES.map((voice) => (
                  <option key={voice} value={voice}>
                    {capitalize(voice)}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t("voice_group_gemini")}>
                {GEMINI_VOICES.map((voice) => (
                  <option key={voice} value={voice}>
                    {voice}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>
      </section>
    </>
  );
}
