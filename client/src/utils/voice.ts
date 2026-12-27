export function speakCommentary(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  const synth = window.speechSynthesis;
  const voices = synth.getVoices();
  const preferredVoice =
    voices.find((v) => v.lang.toLowerCase().startsWith('en-in')) ||
    voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
    null;

  // Split into short chunks to avoid desktop Chrome's 15-second utterance cutoff
  const chunks = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const chunk of chunks.slice(0, 3)) {
    const utter = new SpeechSynthesisUtterance(chunk);
    utter.lang = preferredVoice?.lang || 'en-IN';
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
