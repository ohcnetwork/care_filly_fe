import { Pause, Play } from "lucide-react";
import { useRef, useState } from "react";

import { useTranslation } from "@/hooks/useTranslation";

function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, "0")}`;
}

interface AudioPlayerProps {
  src: string;
}

export function AudioPlayer({ src }: AudioPlayerProps) {
  const { t } = useTranslation();
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) void audio.play().catch(() => {});
    else audio.pause();
  };

  return (
    <div
      className="flex items-center gap-2.5 rounded-lg bg-gray-100 px-2.5 py-2"
      // Keeps scrubbing from starting a drag of the floating button.
      onPointerDown={(e) => e.stopPropagation()}
    >
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
      />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? t("pause") : t("play")}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-500 text-white shadow-sm transition-colors hover:bg-gray-600"
      >
        {playing ? (
          <Pause className="h-3.5 w-3.5 fill-current" />
        ) : (
          <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
        )}
      </button>
      <div className="relative h-4 min-w-0 flex-1">
        <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-gray-300">
          <div
            className="h-full rounded-full bg-gray-500"
            style={{
              width: `${duration > 0 && Number.isFinite(duration) ? Math.min(100, (time / duration) * 100) : 0}%`,
            }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={Number.isFinite(duration) ? duration : 0}
          step="any"
          value={time}
          aria-label={t("seek")}
          onChange={(e) => {
            const next = Number(e.target.value);
            if (audioRef.current) audioRef.current.currentTime = next;
            setTime(next);
          }}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none bg-transparent focus-visible:outline-hidden [&::-moz-range-thumb]:h-3 [&::-moz-range-thumb]:w-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-gray-500 [&::-moz-range-track]:bg-transparent [&::-webkit-slider-runnable-track]:bg-transparent [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-gray-500 [&::-webkit-slider-thumb]:shadow-sm"
        />
      </div>
      <span className="shrink-0 text-[11px] tabular-nums text-gray-500">
        {formatTime(time)} / {formatTime(duration)}
      </span>
    </div>
  );
}
