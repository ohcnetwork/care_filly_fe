import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  Loader2,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";

import {
  MAX_SESSIONS_PER_USER,
  RETENTION_HOURS,
  type StoredSession,
} from "@/lib/segment-store";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import { AudioPlayer } from "@/components/filly/AudioPlayer";

import { useTranslation } from "@/hooks/useTranslation";

const STATUS_STYLE: Record<StoredSession["status"], string> = {
  uploaded: "text-primary-700",
  partial: "text-amber-600",
  pending: "text-gray-500",
};

const STATUS_LABEL: Record<StoredSession["status"], string> = {
  uploaded: "history_uploaded",
  partial: "history_partial",
  pending: "history_unfinished",
};

function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, "0")}`;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

interface RowProps {
  session: StoredSession;
  expanded: boolean;
  onToggle: () => void;
  loadAudio: (sessionId: string) => Promise<Blob | null>;
  onProcess: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
}

function HistoryRow({
  session,
  expanded,
  onToggle,
  loadAudio,
  onProcess,
  onDelete,
}: RowProps) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    if (!expanded) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    void loadAudio(session.sessionId).then((blob) => {
      if (cancelled) return;
      if (!blob) {
        setMissing(true);
        return;
      }
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
      setMissing(false);
    };
  }, [expanded, loadAudio, session.sessionId]);

  const details: [string, string][] = [
    [t("segments"), String(session.segmentCount)],
    [t("size"), formatSize(session.bytes)],
  ];

  return (
    <div className="mb-1.5 overflow-hidden rounded-lg border border-gray-200 bg-white">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={cn(
          "flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left transition-colors",
          expanded
            ? "border-b border-gray-200 bg-gray-100"
            : "bg-gray-50 hover:bg-gray-100",
        )}
      >
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-gray-700">
            {new Date(session.createdAt).toLocaleString(undefined, {
              day: "numeric",
              month: "short",
              hour: "numeric",
              minute: "2-digit",
            })}
          </div>
          <div className="text-[11px] text-gray-500">
            {formatDuration(session.durationMs)} ·{" "}
            <span className={STATUS_STYLE[session.status]}>
              {t(STATUS_LABEL[session.status])}
            </span>
          </div>
        </div>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-gray-400 transition-transform",
            expanded && "rotate-180 text-primary-600",
          )}
        />
      </button>
      {expanded && (
        <div className="space-y-3 bg-white p-2.5">
          {url ? (
            <AudioPlayer src={url} />
          ) : missing ? (
            <p className="py-2 text-center text-xs text-gray-500">
              {t("no_audio_stored")}
            </p>
          ) : (
            <div className="flex justify-center py-2">
              <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
            </div>
          )}
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px]">
            {details.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-gray-400">{label}</dt>
                <dd className="truncate font-medium text-gray-700">{value}</dd>
              </div>
            ))}
            <div className="col-span-2 min-w-0">
              <dt className="text-gray-400">{t("session_id")}</dt>
              <dd
                className="truncate font-mono font-medium text-gray-700"
                title={session.sessionId}
              >
                {session.sessionId}
              </dd>
            </div>
          </dl>
          {confirmingDelete ? (
            <div className="space-y-2 rounded-lg border border-red-100 bg-red-50 px-3 py-2">
              <p className="text-xs text-red-700">
                {t("delete_recording_confirm")}
              </p>
              <div className="flex justify-end gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 bg-white px-3 text-xs"
                  onClick={() => setConfirmingDelete(false)}
                >
                  {t("cancel")}
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="h-7 px-3 text-xs"
                  onClick={() => onDelete(session.sessionId)}
                >
                  {t("delete")}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Button
                variant="outline_primary"
                size="sm"
                className="h-7 flex-1 text-xs"
                onClick={() => onProcess(session.sessionId)}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {t("process_again")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-gray-500 hover:bg-red-50 hover:text-red-600"
                onClick={() => setConfirmingDelete(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                {t("delete")}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface RecordingHistoryPanelProps {
  sessions: StoredSession[];
  isLoading: boolean;
  loadAudio: (sessionId: string) => Promise<Blob | null>;
  onBack: () => void;
  onProcess: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onClear: () => void;
}

/** Recordings kept on this device; replaces the settings lists inside the menu. */
export function RecordingHistoryPanel({
  sessions,
  isLoading,
  loadAudio,
  onBack,
  onProcess,
  onDelete,
  onClear,
}: RecordingHistoryPanelProps) {
  const { t } = useTranslation();
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (sessions.length === 0) setConfirmingClear(false);
  }, [sessions.length]);

  return (
    <div onPointerDown={(e) => e.stopPropagation()}>
      <div className="flex items-center justify-between border-b border-gray-100 px-2 py-1.5 bg-linear-to-r from-primary-100 to-transparent">
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="size-6 text-gray-500"
            title={t("back")}
            aria-label={t("back")}
            onClick={onBack}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="text-[11px] font-semibold tracking-wide text-gray-500 uppercase">
            {t("recording_history")}
          </span>
        </div>
        {sessions.length > 0 && !confirmingClear && (
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px] text-gray-500 hover:bg-red-50 hover:text-red-600"
            onClick={() => setConfirmingClear(true)}
          >
            {t("clear_all")}
          </Button>
        )}
      </div>
      <div className="max-h-72 overflow-y-auto p-1">
        {isLoading ? (
          <div className="flex items-center justify-center py-4">
            <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
          </div>
        ) : sessions.length === 0 ? (
          <p className="px-2 py-3 text-xs text-gray-500">
            {t("no_recordings")}
          </p>
        ) : (
          sessions.map((session) => (
            <HistoryRow
              key={session.sessionId}
              session={session}
              expanded={expandedIds.has(session.sessionId)}
              onToggle={() =>
                setExpandedIds((ids) => {
                  const next = new Set(ids);
                  if (!next.delete(session.sessionId))
                    next.add(session.sessionId);
                  return next;
                })
              }
              loadAudio={loadAudio}
              onProcess={onProcess}
              onDelete={onDelete}
            />
          ))
        )}
      </div>
      {confirmingClear ? (
        <div className="space-y-2 border-t border-red-100 bg-red-50 px-3 py-2">
          <p className="text-xs text-red-700">
            {t("clear_all_confirm", { n: sessions.length })}
          </p>
          <div className="flex justify-end gap-2">
            <Button
              variant="outline"
              size="sm"
              className="h-7 bg-white px-3 text-xs"
              onClick={() => setConfirmingClear(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="h-7 px-3 text-xs"
              onClick={() => {
                setConfirmingClear(false);
                onClear();
              }}
            >
              {t("clear_all")}
            </Button>
          </div>
        </div>
      ) : (
        <p className="border-t border-gray-100 px-3 py-1.5 text-[10px] text-gray-400">
          {t("history_kept_note", {
            n: MAX_SESSIONS_PER_USER,
            hours: RETENTION_HOURS,
          })}
        </p>
      )}
    </div>
  );
}

/** Menu button that opens the history view. */
export function RecordingHistoryButton({
  onClick,
  count,
}: {
  onClick: () => void;
  count: number;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 border-t border-gray-100 px-3 py-2.5 text-left text-xs text-gray-600 transition-colors hover:bg-gray-50"
    >
      <History className="h-3.5 w-3.5" />
      {t("recording_history")}
      {count > 0 && (
        <span className="rounded-full bg-gray-100 px-1.5 text-[10px] leading-4 text-gray-600 tabular-nums">
          {count}
        </span>
      )}
      <ChevronRight className="ml-auto h-3.5 w-3.5 text-gray-400" />
    </button>
  );
}
