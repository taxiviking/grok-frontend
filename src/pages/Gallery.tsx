import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";

interface ImageRecord {
  id: string;
  url: string;
  type: 'text-to-image' | 'image-to-image' | 'i2i-original';
  createdAt: number;
  sessionId?: string;
}

interface SessionGroup {
  sessionId: string;
  original: ImageRecord | null;
  edits: ImageRecord[];
  createdAt: number;
}

const TYPE_LABEL: Record<ImageRecord["type"], string> = {
  "text-to-image": "Text → Image",
  "image-to-image": "Image → Image",
  "i2i-original": "Original",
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

function parseExportFilename(filename: string): Pick<ImageRecord, "type" | "createdAt" | "sessionId"> {
  const m = filename.match(/^(\d{4}-\d{2}-\d{2}T)(\d{2})-(\d{2})-(\d{2})-(\d{3})Z/);
  const createdAt = m ? new Date(`${m[1]}${m[2]}:${m[3]}:${m[4]}.${m[5]}Z`).getTime() : 0;
  const sessionMatch = filename.match(/-([a-f0-9]{8})\.[^.]+$/);
  const sessionId = sessionMatch ? sessionMatch[1] : undefined;
  let type: ImageRecord["type"];
  if (filename.includes("i2i-original")) {
    type = "i2i-original";
  } else if (filename.includes("text-to-image")) {
    type = "text-to-image";
  } else {
    type = "image-to-image";
  }
  return { type, createdAt, sessionId };
}

export default function Gallery() {
  const [images, setImages] = useState<ImageRecord[]>([]);
  const [expanded, setExpanded] = useState<ImageRecord | null>(null);
  const [showingOriginal, setShowingOriginal] = useState(false);
  const touchStartX = useRef<number | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    fetch("/api/list-exports")
      .then((r) => (r.ok ? r.json() : []))
      .then((files: string[]) => {
        const records: ImageRecord[] = files.map((f) => ({
          id: `export:${f}`,
          url: `/exports/${f}`,
          ...parseExportFilename(f),
        }));
        setImages(records.sort((a, b) => b.createdAt - a.createdAt));
      })
      .catch(() => {});
  }, []);

  // Split into sessions and standalone
  const sessionMap = new Map<string, { original: ImageRecord | null; edits: ImageRecord[] }>();
  const standalone: ImageRecord[] = [];

  for (const img of images) {
    if (img.sessionId) {
      const group = sessionMap.get(img.sessionId) ?? { original: null, edits: [] };
      if (img.type === "i2i-original") {
        group.original = img;
      } else {
        group.edits.push(img);
      }
      sessionMap.set(img.sessionId, group);
    } else {
      if (img.type !== "i2i-original") standalone.push(img);
    }
  }

  const sessionGroups: SessionGroup[] = Array.from(sessionMap.entries())
    .map(([sessionId, { original, edits }]) => ({
      sessionId,
      original,
      edits: edits.sort((a, b) => a.createdAt - b.createdAt),
      createdAt: original?.createdAt ?? edits[0]?.createdAt ?? 0,
    }))
    .sort((a, b) => b.createdAt - a.createdAt);

  // Flat list for lightbox nav (exclude originals — accessed via "View Original" button)
  const navImages = [
    ...standalone,
    ...sessionGroups.flatMap((g) => g.edits),
  ].sort((a, b) => b.createdAt - a.createdAt);

  const expandedIdx = expanded ? navImages.findIndex((r) => r.id === expanded.id) : -1;

  const goNext = useCallback(() => {
    if (expandedIdx < navImages.length - 1) { setExpanded(navImages[expandedIdx + 1]); setShowingOriginal(false); }
  }, [expandedIdx, navImages]);
  const goPrev = useCallback(() => {
    if (expandedIdx > 0) { setExpanded(navImages[expandedIdx - 1]); setShowingOriginal(false); }
  }, [expandedIdx, navImages]);

  useEffect(() => {
    document.body.style.overflow = expanded ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setExpanded(null); setShowingOriginal(false); }
      else if (e.key === "ArrowLeft") goPrev();
      else if (e.key === "ArrowRight") goNext();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, goPrev, goNext]);

  const handleDelete = useCallback(
    (id: string) => {
      const filename = id.replace(/^export:/, '');
      fetch('/api/delete-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename }),
      }).catch(() => {});
      setImages((prev) => prev.filter((r) => r.id !== id));
      if (expanded?.id === id) { setExpanded(null); setShowingOriginal(false); }
    },
    [expanded]
  );

  const handleEdit = useCallback(
    (record: ImageRecord) => {
      navigate("/", { state: { imageUrl: record.url } });
    },
    [navigate]
  );

  // Find original for the currently expanded edit
  const expandedSessionOriginal = expanded?.sessionId
    ? (sessionMap.get(expanded.sessionId)?.original ?? null)
    : null;

  const displayedRecord = showingOriginal && expandedSessionOriginal
    ? expandedSessionOriginal
    : expanded;


  return (
    <div className="page">
      <h1>Gallery</h1>
      <p className="subtitle">All generated images, stored locally in your browser.</p>

      {navImages.length === 0 ? (
        <p className="gallery-empty">No images yet — generate some and they will appear here.</p>
      ) : (
        <div className="gallery-grid">
          {navImages.map((record) => (
            <button
              key={record.id}
              className="gallery-thumb-btn"
              onClick={() => { setExpanded(record); setShowingOriginal(false); }}
              title={`${TYPE_LABEL[record.type]} · ${formatDate(record.createdAt)}`}
            >
              <img src={record.url} alt={TYPE_LABEL[record.type]} className="gallery-thumb" />
              <span className="gallery-thumb-badge">{record.type === "text-to-image" ? "T→I" : "I→I"}</span>
            </button>
          ))}
        </div>
      )}

      {expanded && displayedRecord && (
        <div
          className="lightbox-overlay"
          onClick={() => { setExpanded(null); setShowingOriginal(false); }}
          onTouchStart={(e) => { touchStartX.current = e.touches[0].clientX; }}
          onTouchEnd={(e) => {
            if (touchStartX.current === null) return;
            const dx = e.changedTouches[0].clientX - touchStartX.current;
            touchStartX.current = null;
            if (Math.abs(dx) < 50) return;
            if (dx > 0) goPrev(); else goNext();
          }}
        >
          {!showingOriginal && expandedIdx > 0 && (
            <button className="lightbox-nav lightbox-nav--prev lightbox-nav--desktop" onClick={(e) => { e.stopPropagation(); goPrev(); }}>&#8249;</button>
          )}
          {!showingOriginal && expandedIdx < navImages.length - 1 && (
            <button className="lightbox-nav lightbox-nav--next lightbox-nav--desktop" onClick={(e) => { e.stopPropagation(); goNext(); }}>&#8250;</button>
          )}
          <div className="lightbox-panel">
            <div className="lightbox-bottom" onClick={(e) => e.stopPropagation()}>
            <div className="lightbox-meta">
              <span className="lightbox-meta-type">{TYPE_LABEL[displayedRecord.type]}</span>
              {expanded?.sessionId && !showingOriginal && (() => {
                const group = sessionMap.get(expanded.sessionId);
                const editIdx = group ? group.edits.findIndex(e => e.id === expanded.id) : -1;
                return editIdx >= 0 ? <span className="lightbox-meta-session">Edit {editIdx + 1} of {group!.edits.length}</span> : null;
              })()}
              <span className="lightbox-meta-date">{formatDate(displayedRecord.createdAt)}</span>
            </div>
            <div className="lightbox-actions">
              {expandedSessionOriginal && !showingOriginal && (
                <button type="button" className="btn-secondary btn-session" onClick={() => setShowingOriginal(true)}>
                  View Original
                </button>
              )}
              {showingOriginal && (
                <button type="button" className="btn-secondary btn-session" onClick={() => setShowingOriginal(false)}>
                  Back to Edit
                </button>
              )}
              <button type="button" className="lightbox-icon-btn lightbox-icon-btn--edit" onClick={() => handleEdit(displayedRecord)} title="Edit this image">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
              </button>
              <a href={displayedRecord.url} download="grok-image.png" className="lightbox-icon-btn lightbox-icon-btn--download" title="Download">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
              </a>
              <button type="button" className="lightbox-icon-btn lightbox-icon-btn--delete" onClick={() => handleDelete(displayedRecord.id)} title="Delete">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>
              </button>
            </div>
            </div>
            <img src={displayedRecord.url} alt="Generated" className="lightbox-img" />
            {!showingOriginal && (expandedIdx > 0 || expandedIdx < navImages.length - 1) && (
              <div className="lightbox-nav-mobile" onClick={(e) => e.stopPropagation()}>
                <button
                  className="lightbox-nav-mobile-btn"
                  onClick={goPrev}
                  disabled={expandedIdx <= 0}
                >&#8249;</button>
                <button
                  className="lightbox-nav-mobile-btn"
                  onClick={goNext}
                  disabled={expandedIdx >= navImages.length - 1}
                >&#8250;</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
