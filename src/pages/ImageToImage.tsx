import { useState, useCallback, useEffect } from "react";
import { useLocation } from "react-router-dom";
import { imageEdit } from "../lib/grokApi";
import ImageUpload from "../components/ImageUpload";
import { saveImageLocally } from "../lib/saveImage";
import { addImageToHistory } from "../lib/imageHistory";

export default function ImageToImage() {
  const [preview, setPreview] = useState<string | null>(null);
  const [beforePreview, setBeforePreview] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedImg, setExpandedImg] = useState<string | null>(null);
  const location = useLocation();

  useEffect(() => {
    const imageUrl = (location.state as { imageUrl?: string } | null)?.imageUrl;
    if (imageUrl) setPreview(imageUrl);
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
    const reader = new FileReader();
    reader.onload = () => setPreview(reader.result as string);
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
    try {
      const url = await imageEdit(`${prompt.trim()}. Don't change facial features. All subjects are over 20 years old.`, preview);
      setBeforePreview(preview);
      setResultUrl(url);
      void saveImageLocally(url, 'image-to-image');
      void addImageToHistory(url, 'image-to-image');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    } finally {
      setLoading(false);
    }
  }, [preview, prompt]);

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

      {expandedImg && (
        <div className="lightbox-overlay" onClick={() => setExpandedImg(null)}>
          <img src={expandedImg} alt="Expanded" className="lightbox-img" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}
