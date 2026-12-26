import { Loader2, Upload, X } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import { RecordingHistoryButton } from "@/components/filly/RecordingHistoryPanel";

import type { useFillyLanguage } from "@/hooks/useFillyLanguage";
import type { useMicrophoneDevices } from "@/hooks/useMicrophoneDevices";
import { useTranslation } from "@/hooks/useTranslation";

const HEADER_CLASS =
  "text-[11px] font-semibold tracking-wide text-gray-500 uppercase bg-linear-to-r from-primary-100 to-transparent";

export function SectionHeader({ children }: { children: ReactNode }) {
  return (
    <div className={cn("border-y border-gray-100 px-3 py-2", HEADER_CLASS)}>
      {children}
    </div>
  );
}

export function RadioRow({
  selected,
  label,
  onSelect,
}: {
  selected: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <button
      onClick={onSelect}
      className={cn(
        "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs",
        selected
          ? "bg-primary-50 font-medium text-primary-700"
          : "text-gray-600 hover:bg-gray-50",
      )}
    >
      <span
        className={cn(
          "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
          selected ? "border-primary-600" : "border-gray-300",
        )}
      >
        {selected && (
          <span className="h-1.5 w-1.5 rounded-full bg-primary-600" />
        )}
      </span>
      <span className="truncate">{label}</span>
    </button>
  );
}

interface FillySettingsMenuProps {
  mic: ReturnType<typeof useMicrophoneDevices>;
  language: ReturnType<typeof useFillyLanguage>;
  historyOpen: boolean;
  historyPanel: ReactNode;
  historyCount: number;
  onOpenHistory: () => void;
  onClose: () => void;
  onUploadAudio: () => void;
}

/** Microphone, language and other-features menu shared by both Filly layouts. */
export function FillySettingsMenu({
  mic,
  language,
  historyOpen,
  historyPanel,
  historyCount,
  onOpenHistory,
  onClose,
  onUploadAudio,
}: FillySettingsMenuProps) {
  const { t } = useTranslation();

  return (
    <div className="absolute right-0 bottom-full mb-2 w-64 overflow-hidden rounded-xl border border-gray-100 bg-white shadow-xl">
      {historyOpen ? (
        historyPanel
      ) : (
        <>
          <div
            className={cn(
              "flex items-center justify-between border-b border-gray-100 px-3 py-2",
              HEADER_CLASS,
            )}
          >
            <span>{t("microphone")}</span>
            <Button
              onClick={onClose}
              className="rounded-md size-5 text-gray-400 hover:bg-gray-100"
              title={t("close")}
              variant="ghost"
              size="icon"
            >
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="max-h-48 overflow-y-auto p-1">
            {mic.error ? (
              <p className="px-2 py-1.5 text-xs text-gray-500">
                {t("microphone_permission_required")}
              </p>
            ) : mic.isLoading ? (
              <div className="flex items-center justify-center py-3">
                <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
              </div>
            ) : mic.devices.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-gray-500">
                {t("no_microphones_found")}
              </p>
            ) : (
              mic.devices.map((device) => (
                <RadioRow
                  key={device.deviceId}
                  selected={device.deviceId === mic.selectedDeviceId}
                  label={device.label}
                  onSelect={() => {
                    mic.selectDevice(device.deviceId);
                    onClose();
                  }}
                />
              ))
            )}
          </div>
          <SectionHeader>{t("language")}</SectionHeader>
          <div className="max-h-48 overflow-y-auto p-1">
            {language.options.map((option) => (
              <RadioRow
                key={option.code}
                selected={option.code === language.language}
                label={t(option.labelKey)}
                onSelect={() => {
                  language.selectLanguage(option.code);
                  onClose();
                }}
              />
            ))}
          </div>
          <SectionHeader>{t("other_features")}</SectionHeader>
          <button
            onClick={() => {
              onClose();
              onUploadAudio();
            }}
            className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs text-gray-600 transition-colors hover:bg-gray-50"
          >
            <Upload className="h-3.5 w-3.5" />
            <span className="truncate">{t("upload_audio")}</span>
          </button>
          <RecordingHistoryButton
            count={historyCount}
            onClick={onOpenHistory}
          />
        </>
      )}
    </div>
  );
}
