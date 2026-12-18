// Tiny WebAudio synth: every sound is oscillators and filtered noise made
// on the spot, so the game ships no audio files and loads nothing.

let context = null;
let muted = false;

export function setMuted(value) {
  muted = value;
}
export function isMuted() {
  return muted;
}

function ensureContext() {
  if (!context) {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return null;
    context = new AudioCtor();
  }
  if (context.state === "suspended") context.resume();
  return context;
}

// One enveloped tone. `slideTo` bends the pitch, which is most of the
// character: cards thock downward, heals chime upward, clashes boom.
function tone({ freq, slideTo = null, type = "sine", seconds = 0.18, gain = 0.16, delay = 0 }) {
  if (muted) return;
  const ctx = ensureContext();
  if (!ctx) return;
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), start + seconds);
  amp.gain.setValueAtTime(0.0001, start);
  amp.gain.exponentialRampToValueAtTime(gain, start + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, start + seconds);
  osc.connect(amp).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + seconds + 0.05);
}

function noiseBurst({ seconds = 0.12, gain = 0.1, delay = 0, lowpass = 1800 }) {
  if (muted) return;
  const ctx = ensureContext();
  if (!ctx) return;
  const start = ctx.currentTime + delay;
  const frames = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = lowpass;
  const amp = ctx.createGain();
  amp.gain.value = gain;
  source.connect(filter).connect(amp).connect(ctx.destination);
  source.start(start);
}

export const sounds = {
  click() {
    tone({ freq: 660, slideTo: 520, type: "triangle", seconds: 0.07, gain: 0.08 });
  },
  select() {
    tone({ freq: 880, type: "sine", seconds: 0.06, gain: 0.06 });
  },
  deal() {
    noiseBurst({ seconds: 0.09, gain: 0.05, lowpass: 3200 });
  },
  play() {
    tone({ freq: 240, slideTo: 110, type: "triangle", seconds: 0.16, gain: 0.2 });
    noiseBurst({ seconds: 0.07, gain: 0.07, lowpass: 2400 });
  },
  keeperPlay() {
    tone({ freq: 180, slideTo: 90, type: "triangle", seconds: 0.18, gain: 0.18 });
    noiseBurst({ seconds: 0.07, gain: 0.06, lowpass: 1600 });
  },
  burn() {
    noiseBurst({ seconds: 0.3, gain: 0.12, lowpass: 900 });
    tone({ freq: 320, slideTo: 70, type: "sawtooth", seconds: 0.28, gain: 0.05 });
  },
  heal() {
    tone({ freq: 523, type: "sine", seconds: 0.22, gain: 0.1 });
    tone({ freq: 784, type: "sine", seconds: 0.3, gain: 0.1, delay: 0.09 });
  },
  clash(big = false) {
    tone({ freq: big ? 120 : 150, slideTo: 45, type: "sine", seconds: 0.4, gain: 0.3 });
    noiseBurst({ seconds: 0.18, gain: 0.14, lowpass: 700 });
    tone({ freq: 1240, slideTo: 900, type: "square", seconds: 0.08, gain: 0.03 });
  },
  standoff() {
    tone({ freq: 392, type: "triangle", seconds: 0.2, gain: 0.09 });
    tone({ freq: 392, type: "triangle", seconds: 0.24, gain: 0.09, delay: 0.16 });
  },
  roundStart() {
    tone({ freq: 440, type: "triangle", seconds: 0.16, gain: 0.09 });
    tone({ freq: 659, type: "triangle", seconds: 0.22, gain: 0.09, delay: 0.1 });
  },
  victory() {
    [523, 659, 784, 1047, 1319].forEach((freq, i) =>
      tone({ freq, type: "triangle", seconds: 0.42, gain: 0.13, delay: i * 0.13 }));
    noiseBurst({ seconds: 0.5, gain: 0.04, lowpass: 5000, delay: 0.2 });
  },
  defeat() {
    [392, 330, 262, 196].forEach((freq, i) =>
      tone({ freq, slideTo: freq * 0.94, type: "triangle", seconds: 0.5, gain: 0.12, delay: i * 0.2 }));
  },
};
