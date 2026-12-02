import { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { getConnectivityGeneration, isOnline } from "../lib/api";

type Work = { signal: AbortSignal; run: () => Promise<void> };
type PreviewQueue = (signal: AbortSignal, run: () => Promise<void>) => void;

/** One small queue per mounted gallery, shared by its visible cards. */
export function createPreviewQueue(limit: number): PreviewQueue {
  const waiting: Work[] = [];
  let active = 0;
  const pump = () => {
    while (active < limit && waiting.length) {
      const task = waiting.shift()!;
      if (task.signal.aborted) continue;
      active++;
      void task.run().catch(() => {}).finally(() => { active--; pump(); });
    }
  };
  return (signal, run) => {
    if (signal.aborted) return;
    const task = { signal, run };
    waiting.push(task);
    signal.addEventListener("abort", () => {
      const index = waiting.indexOf(task);
      if (index >= 0) waiting.splice(index, 1);
    }, { once: true });
    pump();
  };
}

const rasterTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/** A private preview is mounted only with matching native session/snapshot evidence. No persistent image cache. */
export function FileGalleryPreview({ path, queue }: { path: string; queue: PreviewQueue }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [decoded, setDecoded] = useState(false);
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setUrl(null);
    setDecoded(false);
    if (!visible) return;
    const controller = new AbortController();
    const generation = getConnectivityGeneration();
    const current = () => !controller.signal.aborted && isOnline() && generation === getConnectivityGeneration();
    let objectUrl: string | null = null;
    queue(controller.signal, async () => {
      if (!current()) return;
      try {
        const response = await fetch(path, { signal: controller.signal, credentials: "same-origin", cache: "no-store", redirect: "error" });
        if (!response.ok || response.headers.has("x-nootion-offline") || !rasterTypes.has(response.headers.get("content-type") ?? "")) {
          await response.body?.cancel();
          return;
        }
        const blob = await response.blob();
        if (!current()) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch { /* unavailable: keep the neutral placeholder */ }
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path, queue, visible]);

  return (
    <div ref={ref} className="relative h-full w-full">
      {(!visible || !decoded) && <div data-file-preview-unavailable className="absolute inset-0 flex items-center justify-center text-neutral-300 dark:text-neutral-600"><FileText size={32} strokeWidth={1.5} /></div>}
      {visible && url && <img data-file-preview src={url} alt="" className={`h-full w-full object-cover object-center ${decoded ? "" : "invisible"}`}
        onLoad={() => { URL.revokeObjectURL(url); setDecoded(true); }}
        onError={() => { URL.revokeObjectURL(url); setDecoded(false); setUrl(null); }} />}
    </div>
  );
}
