import { Keyboard, Loader2, Mic, MicOff, Square } from "lucide-react";
import { type ReactNode, useEffect } from "react";

import { RadioRow, SectionHeader } from "@/components/filly/FillySettingsMenu";

import type { useFillyLanguage } from "@/hooks/useFillyLanguage";
import type { useMicrophoneDevices } from "@/hooks/useMicrophoneDevices";
import { useTranslation } from "@/hooks/useTranslation";

const WIDTH = 256;

function ActionRow({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-gray-700 hover:bg-gray-50"
    >
      {icon}
      <span className="truncate">{label}</span>
    </button>
  );
}

interface FillyContextMenuProps {
  x: number;
  y: number;
  /** Filly is listening or working. */
  active: boolean;
  listening: boolean;
  micMuted: boolean;
  mic: ReturnType<typeof useMicrophoneDevices>;
  language: ReturnType<typeof useFillyLanguage>;
  onClose: () => void;
  onStart: () => void;
  onStop: () => void;
  onToggleMic: () => void;
  onType: () => void;
  /** A new microphone or language was chosen while Filly was listening. */
  onSettingsChanged: () => void;
}

/** The right-click menu of Filly: what it is doing, the microphone and the language. */
export function FillyContextMenu({
  x,
  y,
  active,
  listening,
  micMuted,
  mic,
  language,
  onClose,
  onStart,
  onStop,
  onToggleMic,
  onType,
  onSettingsChanged,
}: FillyContextMenuProps) {
  const { t } = useTranslation();

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target as Element).closest("[data-filly-menu]")) onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const run = (action: () => void) => () => {
    onClose();
    action();
  };

  const left = Math.max(12, Math.min(x, window.innerWidth - WIDTH - 12));
  const placement =
    y > window.innerHeight / 2
      ? { bottom: Math.max(12, window.innerHeight - y) }
      : { top: Math.max(12, y) };

  return (
    <div
      data-filly-menu=""
      role="menu"
      className="fixed z-10001 max-h-[80vh] overflow-y-auto rounded-xl border border-gray-100 bg-white shadow-xl"
      style={{ left, width: WIDTH, ...placement }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="p-1">
        {active ? (
          <ActionRow
            icon={<Square className="size-3.5" />}
            label={t("stop_filly")}
            onClick={run(onStop)}
          />
        ) : (
          <ActionRow
            icon={<Mic className="size-3.5" />}
            label={t("agent_ask_filly")}
            onClick={run(onStart)}
          />
        )}
        {listening && (
          <ActionRow
            icon={
              micMuted ? (
                <Mic className="size-3.5" />
              ) : (
                <MicOff className="size-3.5" />
              )
            }
            label={t(micMuted ? "unmute_microphone" : "mute_microphone")}
            onClick={run(onToggleMic)}
          />
        )}
        <ActionRow
          icon={<Keyboard className="size-3.5" />}
          label={t("type_a_command")}
          onClick={run(onType)}
        />
      </div>
      <SectionHeader>{t("microphone")}</SectionHeader>
      <div className="max-h-48 overflow-y-auto p-1">
        {mic.error ? (
          <p className="px-2 py-1.5 text-xs text-gray-500">
            {t("microphone_permission_required")}
          </p>
        ) : mic.isLoading ? (
          <div className="flex items-center justify-center py-3">
            <Loader2 className="size-4 animate-spin text-gray-400" />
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
                onSettingsChanged();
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
              onSettingsChanged();
            }}
          />
        ))}
      </div>
    </div>
  );
}
