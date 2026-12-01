const ACTION_CUES = {
  like: { start: 620, end: 320, seconds: .075, volume: .055, vibration: 12, maxAge: 1200 },
  post: { start: 420, end: 660, seconds: .12, volume: .045, vibration: 18 },
}

let audio

function feedbackAllowed() {
  return typeof window !== 'undefined' && !document.hidden &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function tapHaptic(duration = 12) {
  if (!feedbackAllowed()) return
  try { navigator.vibrate?.(duration) } catch { /* Haptics are optional. */ }
}

function warmAudio() {
  const Audio = window.AudioContext || window.webkitAudioContext
  if (!Audio) return null
  try {
    if (!audio || audio.state === 'closed') audio = new Audio()
    const ready = audio.state === 'running' ? null : audio.resume().catch(() => {})
    return { context: audio, ready }
  } catch {
    return null
  }
}

function playTone(context, cue) {
  try {
    const now = context.currentTime
    const tone = context.createOscillator()
    const volume = context.createGain()
    tone.frequency.setValueAtTime(cue.start, now)
    tone.frequency.exponentialRampToValueAtTime(cue.end, now + cue.seconds)
    volume.gain.setValueAtTime(.001, now)
    volume.gain.exponentialRampToValueAtTime(cue.volume, now + .01)
    volume.gain.exponentialRampToValueAtTime(.001, now + cue.seconds)
    tone.connect(volume)
    volume.connect(context.destination)
    tone.onended = () => { tone.disconnect(); volume.disconnect() }
    tone.start(now)
    tone.stop(now + cue.seconds)
  } catch { /* Browser audio may be unavailable. */ }
}

/** Warm audio on the gesture and confirm only after the action succeeds. */
export function prepareActionFeedback(action) {
  const cue = ACTION_CUES[action]
  if (!cue || !feedbackAllowed()) return
  const location = window.location.href
  const deadline = performance.now() + (cue.maxAge ?? Infinity)
  const prepared = warmAudio()
  let confirmed = false
  const isCurrent = () => feedbackAllowed() && window.location.href === location && performance.now() <= deadline

  return () => {
    if (confirmed || !isCurrent()) return
    confirmed = true
    tapHaptic(cue.vibration)
    if (!prepared) return
    const { context, ready } = prepared
    if (context.state === 'running') {
      playTone(context, cue)
      return
    }
    const confirmedAt = performance.now()
    void ready?.then(() => {
      if (context.state === 'running' && isCurrent() && performance.now() - confirmedAt < 250) playTone(context, cue)
    })
  }
}
