/** Draws a plain front view of a frame as an SVG data URL: white background, frame 86% of the width (what the try-on expects). */
const INK: Record<string, string> = {
  black: "#1b1b1f", blue: "#1f3f8f", brown: "#5b3a22", gold: "#a8822c", silver: "#7d838c", grey: "#5b6068", transparent: "#a9b7c4",
  tortoise: "url(#t)", red: "#a4202f", pink: "#c25a86", green: "#2f6a45", purple: "#5f3b8c", white: "#c9c9c4", "rose gold": "#b0705f",
};

/** One lens outline centred on 0,0, about 176 wide. The right lens is the mirror image. */
const LENS: Record<string, string> = {
  Rectangle: "M-86-40Q-88-52-74-53L72-56Q88-56 87-40L80 34Q78 50 60 50L-62 48Q-78 48-80 34Z",
  Square: "M-84-58Q-86-70-72-71L70-73Q86-73 85-58L79 52Q77 70 58 70L-60 68Q-77 68-79 52Z",
  Round: "M-78 0A78 78 0 1 1 78 0A78 78 0 1 1-78 0Z",
  "Cat Eye": "M-98-66Q-70-62-30-60L58-54Q84-52 82-28Q78 52 10 56Q-58 58-78 4Q-84-30-98-66Z",
  Aviator: "M-84-52Q-60-64 0-62Q72-62 82-46Q88 0 44 52Q18 80-22 74Q-78 60-86-10Z",
  Geometric: "M-44-66L44-68L86-4L46 62L-44 62L-86-2Z",
  Oval: "M-86 0A86 56 0 1 1 86 0A86 56 0 1 1-86 0Z",
  Clubmaster: "M-86-50Q-60-62 0-60L78-58Q86-56 84-34Q80 58 8 62Q-72 60-80-14Z",
};

export function drawFrame(shape: string, color: string, rim: string, sun: boolean): string {
  const d = LENS[shape] ?? LENS.Rectangle;
  const ink = INK[color] ?? INK.black;
  const lens = sun ? (color === "gold" || color === "brown" ? "#6f5a3c" : "#4a4f57") : "none";
  const thin = `<path d="${d}" fill="${lens}" stroke="${ink}" stroke-width="${rim === "full" ? 13 : 4}"/>`;
  const brow = rim === "half" ? `<path d="${d}" fill="none" stroke="${ink}" stroke-width="15" clip-path="url(#top)"/>` : "";
  const side = (x: number, flip: number) => `<g transform="translate(${x} 120) scale(${flip} 1)">${thin}${brow}<path d="M-88-34L-103-38L-103-22L-84-18Z" fill="${ink}"/></g>`;
  const bridge = shape === "Aviator" ? `<path d="M218 76H262M214 104Q240 90 266 104" fill="none" stroke="${ink}" stroke-width="7"/>` : `<path d="M216 104Q240 84 264 104" fill="none" stroke="${ink}" stroke-width="${rim === "full" ? 12 : 7}"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240"><defs><clipPath id="top"><path d="M-120-100H120V-14H-120Z"/></clipPath><pattern id="t" width="34" height="26" patternUnits="userSpaceOnUse"><path fill="#6b4423" d="M0 0h34v26H0z"/><path fill="#2e1c10" d="M3 4q9-6 13 3t-8 9q-9-3-5-12zM21 13q8-4 10 3t-8 7q-7-4-2-10z"/></pattern></defs><path fill="#fff" d="M0 0h480v240H0z"/>${side(137, 1)}${side(343, -1)}${bridge}</svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}
