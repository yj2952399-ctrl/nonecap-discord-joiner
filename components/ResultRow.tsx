"use client";

export type Row = {
  index: number;
  label: string;
  user?: string;
  status: "pending" | "captcha" | "joined" | "failed" | "skipped";
  message?: string;
};

const style: Record<Row["status"], string> = {
  pending: "border-neutral-800 text-neutral-400",
  captcha: "border-amber-900/60 text-amber-300",
  joined: "border-emerald-900/60 text-emerald-300",
  failed: "border-red-900/60 text-red-300",
  skipped: "border-sky-900/60 text-sky-300",
};

const tag: Record<Row["status"], string> = {
  pending: "待機",
  captcha: "CAPTCHA",
  joined: "OK",
  failed: "NG",
  skipped: "DRY",
};

export function ResultRow({ row }: { row: Row }) {
  return (
    <div className={`flex items-start gap-3 rounded-lg border bg-neutral-900/40 px-3 py-2 text-[12px] ${style[row.status]}`}>
      <span className="mt-px shrink-0 rounded border border-current/30 px-1.5 py-0.5 text-[10px] font-semibold">{tag[row.status]}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-neutral-200">
          {row.label}
          {row.user ? <span className="ml-1.5 text-neutral-500">@{row.user}</span> : null}
        </p>
        {row.message ? <p className="mt-0.5 break-words opacity-80">{row.message}</p> : null}
      </div>
    </div>
  );
}