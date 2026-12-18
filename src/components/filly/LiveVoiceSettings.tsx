import { Loader2 } from "lucide-react";
import { useState } from "react";

import { Switch } from "@/components/ui/switch";

import { useFillyPreference } from "@/hooks/useFillyPreference";
import { useTranslation } from "@/hooks/useTranslation";

export default function LiveVoiceSettings() {
  const { t } = useTranslation();
  const pref = useFillyPreference();
  const [error, setError] = useState<string | null>(null);

  const handleToggle = async (checked: boolean) => {
    setError(null);
    try {
      await pref.setLiveEnabled(checked);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("failed"));
    }
  };

  return (
    <section className="mt-6 flex flex-col gap-5 sm:flex-row">
      <div className="sm:w-1/4">
        <div className="my-1 text-sm leading-5">
          <p className="mb-2 font-semibold">{t("live_voice")}</p>
          <p className="text-secondary-600">{t("live_voice_description")}</p>
        </div>
      </div>
      <div className="sm:w-3/4">
        <div className="flex h-full items-center rounded-lg bg-white px-4 py-5 shadow-sm sm:px-6">
          <div className="flex w-full items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-gray-900">
                {pref.liveEnabled ? t("live_voice_on") : t("live_voice_off")}
              </p>
              <p className="mt-0.5 text-xs text-gray-500">
                {pref.liveEnabled
                  ? t("live_voice_on_note")
                  : t("live_voice_off_note")}
              </p>
              {(error || pref.error) && (
                <p role="alert" className="mt-1 text-xs text-red-500">
                  {error || pref.error}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {pref.isSaving && (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-gray-400" />
              )}
              <Switch
                checked={pref.liveEnabled}
                disabled={pref.isLoading || pref.isSaving || !!pref.error}
                onCheckedChange={(checked) => void handleToggle(checked)}
                aria-label={t("live_voice")}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
