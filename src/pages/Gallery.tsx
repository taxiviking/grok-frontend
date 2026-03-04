import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { getImageHistory, removeImageFromHistory, type ImageRecord } from "../lib/imageHistory";

const TYPE_LABEL: Record<ImageRecord["type"], string> = {
  "text-to-image": "Text → Image",
  "image-to-image": "Image → Image",
};

function formatDate(ts: number) {
  if (!ts) return "Saved locally";
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseExportFilename(filename: string): Pick<ImageRecord, "type" | "createdAt"> {
  const m = filename.match(/^(\d{4}-\d{2}-\d{2}T)(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/);
  const createdAt = m ? new Date(`${m[1]}${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`).getTime() : 0;
  const type: ImageRecord["type"] = filename.includes("text-to-image") ? "text-to-image" : "image-to-image";
  return { type, createdAt };
}

export default function Gallery() {
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [exportImages, setExportImages] = useState<ImageRecord[]>([]);
  const [expanded, setExpanded] = useState<ImageRecord | null>(null);
  const touchStartX = useRef<number | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    getImageHistory().then(setImages).catch(() => {});
  }, []);

  useEffect(() => {
    fetch("/api/list-exports")
      .then((r) => (r.ok ? r.json() : []))
      .then((files: string[]) => {
        const records: ImageRecord[] = files.map((f) => ({
          id: `export:${f}`,
          url: `/exports/${f}`,
          ...parseExportFilename(f),
        }));
        setExportImages(records);
      })
      .catch(() => {});
  }, []);

  const allImages = [...images, ...exportImages].sort((a, b) => b.createdAt - a.createdAt);
  const expandedIdx = expanded ? allImages.findIndex((r) => r.id === expanded.id) : -1;

  const goNext = useCallback(() => {
    if (expandedIdx < allImages.length - 1) setExpanded(allImages[expandedIdx + 1]);
  }, [expandedIdx, allImages]);
  const goPrev = useCallback(() => {
    if (expandedIdx > 0) setExpanded(allImages[expandedIdx - 1]);
  }, [expandedIdx, allImages]);

  useEffect(() => {
    document.body.style.overflow = expanded ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(null);
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, goPrev, goNext]);

  const handleDelete = useCallback(
    async (id: string) => {
      if (id.startsWith("export:")) {
        setExportImages((prev) => prev.filter((r) => r.id !== id));
      } else {
        await removeImageFromHistory(id).catch(() => {});
        setImages((prev) => prev.filter((r) => r.id !== id));
      }
      if (expanded?.id === id) setExpanded(null);
    },
    [expanded]
  );

  const handleEdit = useCallback(
    (record: ImageRecord) => {
      navigate("/", { state: { imageUrl: record.url } });
    },
    [navigate]
  );

  return (
    <div className="page">
      <h1>Gallery</h1>
      <p className="subtitle">All generated images, stored locally in your browser.</p>

      {allImages.length === 0 ? (
        <p className="gallery-empty">No images yet — generate some and they will appear here.</p>
      ) : (
        <div className="gallery-grid">
          {allImages.map((record) => (
            <button
              key={record.id}
              className="gallery-thumb-btn"
              onClick={() => setExpanded(record)}
              title={`${TYPE_LABEL[record.type]} · ${formatDate(record.createdAt)}`}
            >
              <img src={record.url} alt={TYPE_LABEL[record.type]} className="gallery-thumb" />
              <span className="gallery-thumb-badge">{record.type === "text-to-image" ? "T→I" : "I→I"}</span>
            </button>
          ))}
        </div>
      )}

      {expanded && (
        <div
          className="lightbox-overlay"
          onClick={() => setExpanded(null)}
          onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(dx) < 50) return;
            if (dx > 0) goPrev(); else goNext();
          }}
        >
          {expandedIdx > 0 && (
            <button className="lightbox-nav lightbox-nav--prev" onClick={(e) => { e.stopPropagation(); goPrev(); }}>&#8249;</button>
          )}
          {expandedIdx < allImages.length - 1 && (
            <button className="lightbox-nav lightbox-nav--next" onClick={(e) => { e.stopPropagation(); goNext(); }}>&#8250;</button>
          )}
          <div className="lightbox-panel" onClick={(e) => e.stopPropagation()}>
            <img src={expanded.url} alt="Generated" className="lightbox-img" />
            <div className="lightbox-meta">
              <span className="lightbox-meta-type">{TYPE_LABEL[expanded.type]}</span>
              <span className="lightbox-meta-date">{formatDate(expanded.createdAt)}</span>
            </div>
            <div className="lightbox-actions">
              <button type="button" className="btn-secondary" onClick={() => handleEdit(expanded)}>
                Edit this image
              </button>
              <a href={expanded.url} download="grok-image.png" className="download-link">
                Download
              </a>
              <button type="button" className="btn-ghost" onClick={() => handleDelete(expanded.id)}>
                Delete
              </button>
              <button type="button" className="btn-ghost" onClick={() => setExpanded(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
