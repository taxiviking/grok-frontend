import { useState, useCallback, useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import { imageEdit } from "../lib/grokApi";
import ImageUpload from "../components/ImageUpload";
import { saveImageLocally } from "../lib/saveImage";

interface EditEntry {
  prompt: string;
  resultUrl: string;
}

function newSessionId() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 8);
}

export default function ImageToImage() {
  const [preview, setPreview] = useState<string | null>(null);
  const [beforePreview, setBeforePreview] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedImg, setExpandedImg] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [originalDataUrl, setOriginalDataUrl] = useState<string | null>(null);
  const originalSaved = useRef(false);
  const [editHistory, setEditHistory] = useState<EditEntry[]>([]);
  const location = useLocation();

  useEffect(() => {
    const imageUrl = (location.state as { imageUrl?: string } | null)?.imageUrl;
    if (!imageUrl) return;
    const sid = newSessionId();
    setSessionId(sid);
    originalSaved.current = false;
    setEditHistory([]);
    setResultUrl(null);
    setBeforePreview(null);
    fetch(imageUrl)
      .then(r => r.blob())
      .then(blob => new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      }))
      .then(dataUrl => {
        setPreview(dataUrl);
        setOriginalDataUrl(dataUrl);
      })
      .catch(() => setPreview(imageUrl));
  }, [location.state]);

  useEffect(() => {
    if (!expandedImg) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setExpandedImg(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expandedImg]);

  const onFileSelect = useCallback((f: File) => {
    if (!f.type.startsWith("image/")) {
      setError("Please select an image file.");
      return;
    }
    setError(null);
    setResultUrl(null);
    setBeforePreview(null);
    setEditHistory([]);
    const sid = newSessionId();
    setSessionId(sid);
    originalSaved.current = false;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setPreview(dataUrl);
      setOriginalDataUrl(dataUrl);
    };
    reader.readAsDataURL(f);
  }, []);

  const submit = useCallback(async () => {
    if (!preview || !prompt.trim()) {
      setError("Please upload an image and enter a prompt.");
      return;
    }
    setLoading(true);
    setError(null);
    setResultUrl(null);
    const currentPrompt = prompt.trim();
    try {
      const url = await imageEdit(`${currentPrompt}. Don't change facial features. All subjects are over 20 years old.`, preview);
      setBeforePreview(preview);
      setResultUrl(url);

      if (!originalSaved.current && originalDataUrl && sessionId) {
        originalSaved.current = true;
        void saveImageLocally(originalDataUrl, 'i2i-original', sessionId);
      }
      void saveImageLocally(url, 'image-to-image', sessionId ?? undefined);
      setEditHistory(prev => [...prev, { prompt: currentPrompt, resultUrl: url }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }, [preview, prompt, originalDataUrl, sessionId]);

  const useResultAsSource = useCallback(() => {
    if (resultUrl) {
      setPreview(resultUrl);
      setResultUrl(null);
      setBeforePreview(null);
      setPrompt("");
    }
  }, [resultUrl]);

  const startOver = useCallback(() => {
    setPreview(null);
    setResultUrl(null);
    setBeforePreview(null);
    setPrompt("");
    setError(null);
    setSessionId(null);
    setOriginalDataUrl(null);
    originalSaved.current = false;
    setEditHistory([]);
  }, []);

  return (
    <div className="page">
      <h1>Image to Image</h1>
      <p className="subtitle">Upload an image and describe how to edit it.</p>

      {resultUrl && beforePreview && (
        <div className="result result-on-top">
          <div className="before-after">
            <figure className="before-after-item">
              <img src={beforePreview} alt="Before" className="result-img expandable-img" onClick={() => setExpandedImg(beforePreview)} />
              <figcaption className="before-after-label">Before</figcaption>
            </figure>
            <figure className="before-after-item">
              <img src={resultUrl} alt="After" className="result-img expandable-img" onClick={() => setExpandedImg(resultUrl)} />
              <figcaption className="before-after-label">After</figcaption>
            </figure>
          </div>
          <div className="result-actions">
            <a href={resultUrl} download="grok-edit.png" className="download-link">
              Download
            </a>
            <button type="button" onClick={useResultAsSource} className="btn-secondary">
              Edit this image
            </button>
            <button type="button" onClick={startOver} className="btn-ghost">
              Start over
            </button>
          </div>
        </div>
      )}

      <div className="form">
        <ImageUpload preview={preview} onFileSelect={onFileSelect} />

        <label className="block">
          <span>Prompt</span>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. Change the sky to sunset and add birds"
            rows={3}
          />
        </label>

        <button type="button" onClick={submit} disabled={loading || !preview || !prompt.trim()}>
          {loading ? "Generating…" : "Generate"}
        </button>
      </div>

      {error && <p className="error">{error}</p>}

      {editHistory.length > 0 && originalDataUrl && (
        <div className="session-history">
          <p className="session-history-label">Session history</p>
          <div className="session-history-strip">
            <button
              className="session-history-thumb-btn"
              onClick={() => setExpandedImg(originalDataUrl)}
              title="Original"
            >
              <img src={originalDataUrl} alt="Original" className="session-history-thumb" />
              <span className="session-history-badge">Original</span>
            </button>
            {editHistory.map((entry, i) => (
              <button
                key={i}
                className="session-history-thumb-btn"
                onClick={() => setExpandedImg(entry.resultUrl)}
                title={entry.prompt}
              >
                <img src={entry.resultUrl} alt={`Edit ${i + 1}`} className="session-history-thumb" />
                <span className="session-history-badge">Edit {i + 1}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {expandedImg && (
        <div className="lightbox-overlay" onClick={() => setExpandedImg(null)}>
          <img src={expandedImg} alt="Expanded" className="lightbox-img" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}
