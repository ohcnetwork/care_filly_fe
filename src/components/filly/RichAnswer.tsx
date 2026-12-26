import { TriangleAlert } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { cn } from "@/lib/utils";

type Block =
  | { kind: "headline"; text: string }
  | { kind: "point"; text: string; alert: boolean }
  | { kind: "item"; parts: string[] }
  | { kind: "text"; text: string };

/** The answer's own layout: `# headline`, `+ point`, `! attention`, `- name | detail` rows, plain lines. */
function parse(text: string): Block[] {
  const blocks: Block[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("# ")) {
      blocks.push({ kind: "headline", text: line.slice(2) });
    } else if (/^[+!]\s+/.test(line)) {
      blocks.push({
        kind: "point",
        text: line.slice(2).trim(),
        alert: line.startsWith("!"),
      });
    } else if (/^([-*•]|\d+[.)])\s+/.test(line)) {
      const body = line.replace(/^([-*•]|\d+[.)])\s+/, "");
      blocks.push({
        kind: "item",
        parts: body.split("|").map((part) => part.trim()),
      });
    } else {
      blocks.push({ kind: "text", text: line });
    }
  }
  return blocks;
}

/** `**key terms**` in a line, rendered by `strong`. */
function inline(text: string, strong: (part: string) => ReactNode) {
  return text
    .split(/\*\*(.+?)\*\*/gs)
    .map((part, index) => (
      <Fragment key={index}>{index % 2 === 1 ? strong(part) : part}</Fragment>
    ));
}

const plain = (text: string) => text.replace(/\*\*/g, "");
const TIME = /^\d{1,2}[:.]\d{2}(\s?(am|pm))?$/i;

function initials(name: string) {
  const words = plain(name).split(/\s+/).filter(Boolean).slice(0, 2);
  return words.every((word) => /^\p{L}/u.test(word))
    ? words
        .map((word) => word[0])
        .join("")
        .toUpperCase()
    : null;
}

/**
 * An answer as a small card: a headline with its key number large, rows with an
 * initial and chips, plain lines. Rows rise in one after another.
 */
export function RichAnswer({ text }: { text: string }) {
  const blocks = parse(text);
  return (
    <div className="space-y-2.5">
      {blocks.map((block, index) => {
        const style = { animationDelay: `${index * 70}ms` };
        if (block.kind === "headline") {
          return (
            <p
              key={index}
              style={style}
              className="filly-rise text-base leading-snug font-semibold text-gray-900"
            >
              {inline(block.text, (part) => (
                <span
                  className={cn(
                    "px-0.5 font-bold text-emerald-600",
                    // A number is set large; a phrase marked as key stays at text size.
                    part.length <= 6
                      ? "text-2xl leading-none tabular-nums"
                      : "text-emerald-700",
                  )}
                >
                  {part}
                </span>
              ))}
            </p>
          );
        }
        if (block.kind === "point") {
          return block.alert ? (
            <div
              key={index}
              style={style}
              className="filly-rise flex items-start gap-2 rounded-2xl bg-amber-50 px-3 py-2 text-sm leading-snug text-amber-900"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <span>
                {inline(block.text, (part) => (
                  <strong className="font-semibold">{part}</strong>
                ))}
              </span>
            </div>
          ) : (
            <div
              key={index}
              style={style}
              className="filly-rise flex items-start gap-2.5 px-1 text-sm leading-snug text-gray-800"
            >
              <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500" />
              <span>
                {inline(block.text, (part) => (
                  <strong className="font-semibold text-gray-950">
                    {part}
                  </strong>
                ))}
              </span>
            </div>
          );
        }
        if (block.kind === "item") {
          const [title, ...details] = block.parts;
          const mark = initials(title);
          return (
            <div
              key={index}
              style={style}
              className="filly-rise flex items-center gap-3 rounded-2xl bg-gray-50 px-3 py-2"
            >
              {mark && (
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-800">
                  {mark}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">
                  {plain(title)}
                </p>
                {details.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {details.map((detail, at) => (
                      <span
                        key={at}
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px] leading-snug font-medium",
                          TIME.test(plain(detail))
                            ? "bg-emerald-600 text-white"
                            : "bg-white text-gray-600 ring-1 ring-black/5",
                        )}
                      >
                        {plain(detail)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        }
        return (
          <p
            key={index}
            style={style}
            className="filly-rise text-sm leading-relaxed text-gray-700"
          >
            {inline(block.text, (part) => (
              <strong className="rounded-sm bg-emerald-100 px-1 font-semibold text-emerald-900">
                {part}
              </strong>
            ))}
          </p>
        );
      })}
    </div>
  );
}
