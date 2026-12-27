export const speechRates = [0.75, 1, 1.25, 1.5, 2];
export type SpeechPosition = { seconds: number; duration: number; paused: boolean };

// A clip owns the media element for one already synthesized part. Its caller owns the blob URL.
export function playSpeechClip(
  audio: HTMLAudioElement,
  rate: number,
  report: (position: SpeechPosition) => void,
) {
  let finished = false;
  let attempt = 0;
  let complete!: () => void;
  let fail!: (reason: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    complete = resolve;
    fail = reject;
  });
  function duration() {
    return Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  }
  function update() {
    if (finished) return;
    const total = duration();
    report({
      seconds: Number.isFinite(audio.currentTime)
        ? Math.min(total, Math.max(0, audio.currentTime))
        : 0,
      duration: total,
      paused: audio.paused,
    });
  }
  const events = ['timeupdate', 'durationchange', 'loadedmetadata', 'play', 'pause'];
  function finish(error = false) {
    if (finished) return;
    finished = true;
    for (const event of events) audio.removeEventListener(event, update);
    audio.removeEventListener('ended', ended);
    audio.removeEventListener('error', failed);
    audio.pause();
    if (error) fail(new Error('audio_playback_failed'));
    else complete();
  }
  function ended() {
    finish();
  }
  function failed() {
    finish(true);
  }
  async function resume() {
    const request = ++attempt;
    try {
      await audio.play();
    } catch {
      // A deliberate pause can reject the old play() after a later resume.
      if (request === attempt) failed();
    }
  }
  audio.playbackRate = rate;
  for (const event of events) audio.addEventListener(event, update);
  audio.addEventListener('ended', ended);
  audio.addEventListener('error', failed);
  void resume();
  update();
  return {
    done,
    stop: ended,
    toggle() {
      if (finished) return;
      if (audio.paused) void resume();
      else {
        attempt++;
        audio.pause();
      }
      update();
    },
    seek(seconds: number) {
      if (finished || !duration() || !Number.isFinite(seconds)) return;
      audio.currentTime = Math.max(0, Math.min(duration(), seconds));
      update();
    },
    setRate(next: number) {
      if (!finished && speechRates.includes(next)) audio.playbackRate = next;
    },
  };
}
