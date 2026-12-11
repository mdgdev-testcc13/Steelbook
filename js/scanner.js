// Lecture de codes-barres (EAN-13 / UPC) avec la caméra du téléphone.
// Chrome Android sait le faire nativement (BarcodeDetector) ; Safari (iPhone) non :
// on charge alors un équivalent (zxing en WebAssembly) depuis un CDN.

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
let detectorPromise = null;

async function getDetector() {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      if ('BarcodeDetector' in window) {
        try {
          const supported = await window.BarcodeDetector.getSupportedFormats();
          if (FORMATS.some(f => supported.includes(f))) return new window.BarcodeDetector({ formats: FORMATS.filter(f => supported.includes(f)) });
        } catch { /* on passe à l'équivalent */ }
      }
      const { BarcodeDetector } = await import('https://cdn.jsdelivr.net/npm/barcode-detector@2/pure/+esm');
      return new BarcodeDetector({ formats: FORMATS });
    })();
    detectorPromise.catch(() => { detectorPromise = null; });
  }
  return detectorPromise;
}

// Ramène UPC-A (12 chiffres) à l'EAN-13 correspondant et vérifie la clé de contrôle.
export function normalizeCode(raw) {
  let c = String(raw || '').replace(/\D/g, '');
  if (c.length === 12) c = '0' + c;
  if (c.length !== 13 && c.length !== 8) return null;
  const digits = [...c].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((s, d, i) => s + d * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check ? c : null;
}

export const cameraAvailable = () => !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

// Démarre la caméra dans <video> et appelle onCode(code) au premier code valide lu.
// Renvoie une fonction d'arrêt.
export async function startScan(video, onCode, onError) {
  let stream, stopped = false, timer = null;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    stream?.getTracks().forEach(t => t.stop());
    video.srcObject = null;
  };
  try {
    const [detector, s] = await Promise.all([
      getDetector(),
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }),
    ]);
    stream = s;
    if (stopped) { stop(); return stop; }
    video.srcObject = stream;
    video.setAttribute('playsinline', '');
    video.muted = true;
    await video.play();
    let last = null, hits = 0;
    const tick = async () => {
      if (stopped) return;
      try {
        if (video.readyState >= 2) {
          const found = await detector.detect(video);
          const code = found.map(b => normalizeCode(b.rawValue)).find(Boolean);
          // on exige deux lectures identiques d'affilée pour éviter les erreurs de lecture
          if (code) { hits = code === last ? hits + 1 : 1; last = code; }
          if (code && hits >= 2) {
            navigator.vibrate?.(60);
            stop();
            onCode(code);
            return;
          }
        }
      } catch { /* image illisible : on réessaie */ }
      timer = setTimeout(tick, 180);
    };
    tick();
  } catch (e) {
    stop();
    onError?.(e);
  }
  return stop;
}
