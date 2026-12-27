import { LANGUAGES, type LangCode } from './i18n.ts';

export function speakCommentary(text: string, lang: LangCode = 'en', useAiAudio = false): void {
  if (typeof window === 'undefined') return;

  if (useAiAudio) {
    fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    })
      .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('fallback'))))
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => URL.revokeObjectURL(url);
        void audio.play();
      })
      .catch(() => speakOnDevice(text, lang));
    return;
  }

  speakOnDevice(text, lang);
}

function speakOnDevice(text: string, lang: LangCode): void {
  if (!('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  const targetBcp = LANGUAGES.find((l) => l.code === lang)?.bcp47 || 'en-IN';
  const voices = synth.getVoices();
  const preferredVoice =
    voices.find((v) => v.lang.toLowerCase() === targetBcp.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(lang)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
    null;

  const chunks = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const chunk of chunks.slice(0, 3)) {
    const utter = new SpeechSynthesisUtterance(chunk);
    utter.lang = preferredVoice?.lang || targetBcp;
    if (preferredVoice) utter.voice = preferredVoice;
    utter.rate = 1.05;
    synth.speak(utter);
  }
}

export function stopSpeaking(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}
