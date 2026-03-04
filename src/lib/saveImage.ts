export async function saveImageLocally(
  dataUrl: string,
  type: 'text-to-image' | 'image-to-image' | 'image-to-video' | 'i2i-original',
  sessionId?: string
): Promise<void> {
  try {
    await fetch('/api/save-image', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dataUrl, type, sessionId }),
    })
  } catch {
    // Non-critical; silently ignore
  }
}
