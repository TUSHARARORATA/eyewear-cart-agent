// Face reading and try-on, all in the browser. The photo never leaves the device: only the
// face shape, skin tone and width (a few words and one number) go to the server, which checks them.
import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const $ = (s) => document.querySelector(s);
const IRIS_MM = 11.7; // human iris diameter is close to 11.7 mm for almost everyone: our ruler
// The mesh's cheek points sit inside the true face edge: on 14 Track 03 faces the raw width was
// 1.135x below Lenskart's Track 02 median face width for both women (134 mm) and men (142 mm).
const WIDTH_CAL = 1.135;
const FRAME_SHARE = 0.86; // share of a Lenskart product photo's width taken by the frame itself
const P = { top: 10, chin: 152, cheekL: 234, cheekR: 454, jawL: 172, jawR: 397, browL: 54, browR: 284,
  eyeL: 468, eyeR: 473, irisL: [469, 471], irisR: [474, 476], cheekSkinL: 50, cheekSkinR: 280 };

let landmarker = null, mode = null, video = null, still = null, overlay = null, reading = [], running = false;

async function load(runningMode) {
  if (landmarker && mode === runningMode) return landmarker;
  $("#facenote").textContent = "Loading the face reader (runs on this device)...";
  const files = await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  landmarker = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task" },
    runningMode, numFaces: 1,
  });
  mode = runningMode;
  return landmarker;
}

const d = (a, b, w, h) => Math.hypot((a.x - b.x) * w, (a.y - b.y) * h);

/** Measurements from one frame of landmarks, in pixels and mm. */
function measure(lm, w, h) {
  const iris = (d(lm[P.irisL[0]], lm[P.irisL[1]], w, h) + d(lm[P.irisR[0]], lm[P.irisR[1]], w, h)) / 2;
  const mmPerPx = IRIS_MM / iris;
  const W = d(lm[P.cheekL], lm[P.cheekR], w, h), L = d(lm[P.top], lm[P.chin], w, h);
  const J = d(lm[P.jawL], lm[P.jawR], w, h), F = d(lm[P.browL], lm[P.browR], w, h);
  return { mmPerPx, widthMm: W * mmPerPx * WIDTH_CAL, ratio: L / W, jaw: J / W, brow: F / J };
}

/**
 * Face shape from proportions. Cut-offs sit inside the range seen on 14 Track 03 synthetic faces
 * (length/width 1.16-1.32, jaw/width 0.77-0.82). An estimate: the shopper can correct it before using it.
 */
function shapeOf(m) {
  if (m.ratio >= 1.3) return "Oblong";
  if (m.brow >= 1.15) return "Heart";
  if (m.jaw >= 0.795) return "Square";
  if (m.ratio < 1.22) return "Round";
  return "Oval";
}

/** Skin tone from the cheeks' brightness, mapped to the six tones in Lenskart's data. Lighting moves it. */
function skinOf(src, lm, w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  let sum = 0, n = 0;
  for (const i of [P.cheekSkinL, P.cheekSkinR]) {
    const x = Math.round(lm[i].x * w), y = Math.round(lm[i].y * h), r = Math.max(3, Math.round(w / 80));
    const px = g.getImageData(x - r, y - r, 2 * r, 2 * r).data;
    for (let k = 0; k < px.length; k += 4) { sum += 0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2]; n++; }
  }
  const Y = sum / n;
  return Y > 175 ? "Wheatish Fair" : Y > 150 ? "Wheatish" : Y > 125 ? "Wheatish Brown" : Y > 100 ? "Brown" : Y > 70 ? "Dark Brown" : "Very Dark";
}

function median(xs) { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

function settle(src, lm, w, h) {
  const m = measure(lm, w, h);
  reading.push(m);
  if (reading.length > 15) reading.shift();
  const avg = { widthMm: median(reading.map((x) => x.widthMm)), ratio: median(reading.map((x) => x.ratio)),
    jaw: median(reading.map((x) => x.jaw)), brow: median(reading.map((x) => x.brow)) };
  window.faceDebug = avg;
  if (reading.length === 15 || mode === "IMAGE") show(shapeOf(avg), skinOf(src, lm, w, h), avg.widthMm, mode === "IMAGE" ? "photo" : "camera");
  return m;
}

function show(shape, skin, widthMm, from) {
  $("#f-shape").value = shape;
  $("#f-skin").value = skin;
  $("#f-width").value = Math.round(widthMm);
  $("#facenote").textContent = `Read from your ${from}: ${shape.toLowerCase()} face, ${skin.toLowerCase()} skin, about ${Math.round(widthMm)} mm wide. Correct anything that looks wrong, then use it.`;
  $("#faceform").hidden = false;
}

/** Draws the chosen frame on the face, sized by its real width in mm. */
function drawFrame(g, lm, w, h, mmPerPx) {
  if (!overlay?.img.complete || !overlay.img.naturalWidth) return;
  const a = lm[P.eyeL], b = lm[P.eyeR];
  const cx = (a.x + b.x) / 2 * w, cy = (a.y + b.y) / 2 * h;
  const angle = Math.atan2((b.y - a.y) * h, (b.x - a.x) * w);
  const fw = overlay.widthMm / mmPerPx / FRAME_SHARE;
  const fh = fw * overlay.img.naturalHeight / overlay.img.naturalWidth;
  g.save();
  g.translate(cx, cy + fh * 0.04);
  g.rotate(angle);
  g.globalCompositeOperation = "multiply";
  g.drawImage(overlay.img, -fw / 2, -fh / 2, fw, fh);
  g.restore();
}

function paint(src, lm, w, h) {
  const cv = $("#tryon");
  cv.width = w; cv.height = h;
  const g = cv.getContext("2d");
  g.drawImage(src, 0, 0, w, h);
  if (lm) drawFrame(g, lm, w, h, measure(lm, w, h).mmPerPx);
}

async function loop() {
  if (!running) return;
  if (video.readyState >= 2) {
    const w = video.videoWidth, h = video.videoHeight;
    const r = landmarker.detectForVideo(video, performance.now());
    const lm = r.faceLandmarks?.[0];
    if (lm) settle(video, lm, w, h);
    paint(video, lm, w, h);
  }
  requestAnimationFrame(loop);
}

export async function startCamera() {
  stop();
  reading = [];
  try {
    video = document.createElement("video");
    video.playsInline = true; video.muted = true;
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: 960, height: 720 } });
    await video.play();
  } catch (e) {
    $("#facenote").textContent = "No camera here (or permission denied). Upload a selfie instead, or pick your face shape below.";
    $("#faceform").hidden = false;
    return;
  }
  await load("VIDEO");
  $("#stage").hidden = false;
  $("#facenote").textContent = "Look straight at the camera for a second...";
  running = true;
  still = null;
  loop();
}

export async function fromPhoto(file) {
  stop();
  reading = [];
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  await load("IMAGE");
  still = img;
  const r = landmarker.detect(img);
  const lm = r.faceLandmarks?.[0];
  $("#stage").hidden = false;
  still.lm = lm;
  paint(img, lm, img.naturalWidth, img.naturalHeight);
  if (!lm) { $("#facenote").textContent = "No face found in that photo. Try a front-facing selfie in good light."; $("#faceform").hidden = false; return; }
  settle(img, lm, img.naturalWidth, img.naturalHeight);
}

function stop() {
  running = false;
  video?.srcObject?.getTracks().forEach((t) => t.stop());
}

/** Show a product on the face. widthMm is the frame's real width from the catalogue. */
export function tryOn(imageUrl, widthMm, name) {
  const img = new Image();
  img.src = imageUrl;
  overlay = { img, widthMm: widthMm || 138 };
  $("#tryname").textContent = name ? `Trying on: ${name}` : "";
  if (still) img.onload = () => paint(still, still.lm, still.naturalWidth, still.naturalHeight);
  if (!running && !still) $("#facenote").textContent = "Open the camera or upload a selfie to see it on your face.";
}

export function currentFace() {
  if ($("#faceform").hidden || !$("#f-shape").value) return undefined;
  return { shape: $("#f-shape").value, skinTone: $("#f-skin").value || null, gender: $("#f-gender").value || null,
    widthMm: Number($("#f-width").value) || null, from: window.faceFrom || "camera" };
}

window.cartFace = { startCamera, fromPhoto, tryOn, currentFace, stop };
