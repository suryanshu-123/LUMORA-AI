import { Capacitor, registerPlugin } from '@capacitor/core'

export type SpeechState = 'idle' | 'speaking' | 'paused'
export type VoiceSnapshot = { state: SpeechState; messageId: string | null; error: string }

interface NativeSpeechPlugin {
  isAvailable(): Promise<{ available: boolean; reason?: string }>
  speak(options: { text: string; messageId: string }): Promise<void>
  pause(): Promise<void>
  resume(): Promise<void>
  stop(): Promise<void>
  addListener(eventName: 'state', listener: (event: VoiceSnapshot) => void): Promise<{ remove: () => Promise<void> }>
}

const NativeSpeech = registerPlugin<NativeSpeechPlugin>('LumoraSpeech')
const initialSnapshot: VoiceSnapshot = { state: 'idle', messageId: null, error: '' }

class VoiceController {
  private snapshot = initialSnapshot
  private listeners = new Set<(snapshot: VoiceSnapshot) => void>()
  private nativeListener?: { remove: () => Promise<void> }
  private nativeReady = false
  private nativeSetup?: Promise<void>
  private utterance?: SpeechSynthesisUtterance
  private runId = 0

  getSnapshot = () => this.snapshot

  subscribe = (listener: (snapshot: VoiceSnapshot) => void) => {
    this.listeners.add(listener)
    void this.initializeNative()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0 && this.nativeListener) {
        void this.nativeListener.remove()
        this.nativeListener = undefined
        this.nativeReady = false
        this.nativeSetup = undefined
      }
    }
  }

  private update(snapshot: VoiceSnapshot) {
    this.snapshot = snapshot
    this.listeners.forEach((listener) => listener(snapshot))
  }

  private async initializeNative() {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android' || this.nativeReady) return
    if (!this.nativeSetup) {
      this.nativeSetup = (async () => {
        try {
          this.nativeListener = await NativeSpeech.addListener('state', (event) => {
            this.update({ ...event, error: event.error ?? '' })
          })
          const result = await NativeSpeech.isAvailable()
          if (!result.available) throw new Error(result.reason || 'Android text-to-speech is unavailable. Install or enable a TTS engine in device settings.')
          this.nativeReady = true
        } catch (error) {
          this.nativeReady = false
          this.nativeListener = undefined
          this.nativeSetup = undefined
          this.update({ ...initialSnapshot, error: error instanceof Error ? error.message : 'Could not initialize Android text-to-speech.' })
        }
      })()
    }
    await this.nativeSetup
  }

  async speak(text: string, messageId: string) {
    const cleanText = text.trim()
    if (!cleanText) return
    const runId = ++this.runId
    await this.stopPlayback()
    if (runId !== this.runId) return
    this.update(initialSnapshot)
    this.update({ state: 'speaking', messageId, error: '' })

    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      await this.initializeNative()
      if (runId !== this.runId) return
      if (!this.nativeReady) {
        if (!this.snapshot.error) this.update({ ...initialSnapshot, error: 'Android text-to-speech could not be initialized.' })
        return
      }
      try {
        await NativeSpeech.speak({ text: cleanText, messageId })
      } catch (error) {
        if (runId === this.runId) this.update({ ...initialSnapshot, error: error instanceof Error ? error.message : 'Speech could not be started.' })
      }
      return
    }

    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      this.update({ ...initialSnapshot, error: 'Speech output is not available in this browser.' })
      return
    }
    try {
      const utterance = new SpeechSynthesisUtterance(cleanText)
      this.utterance = utterance
      utterance.onstart = () => { if (runId === this.runId) this.update({ state: 'speaking', messageId, error: '' }) }
      utterance.onend = () => { if (runId === this.runId) { this.utterance = undefined; this.update(initialSnapshot) } }
      utterance.onerror = (event) => {
        if (runId === this.runId) {
          this.utterance = undefined
          this.update({ ...initialSnapshot, error: event.error === 'canceled' || event.error === 'interrupted' ? '' : 'Speech playback failed. Check that a speech voice is installed and enabled.' })
        }
      }
      window.speechSynthesis.speak(utterance)
    } catch {
      this.utterance = undefined
      this.update({ ...initialSnapshot, error: 'Speech playback could not be started.' })
    }
  }

  async pause() {
    if (this.snapshot.state !== 'speaking') return
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      try { await NativeSpeech.pause() } catch { this.update({ ...initialSnapshot, error: 'Speech could not be paused on this device.' }) }
    } else if ('speechSynthesis' in window) window.speechSynthesis.pause()
    const currentSnapshot: VoiceSnapshot = this.getSnapshot()
    if (currentSnapshot.state !== 'idle') this.update({ ...currentSnapshot, state: 'paused' })
  }

  async resume() {
    if (this.snapshot.state !== 'paused') return
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      try { await NativeSpeech.resume() } catch { this.update({ ...this.snapshot, error: 'Speech could not be resumed on this device. Pause other audio and try again.' }); return }
    } else if ('speechSynthesis' in window) window.speechSynthesis.resume()
    this.update({ ...this.snapshot, state: 'speaking' })
  }

  async stop() {
    this.runId++
    await this.stopPlayback()
    this.update(initialSnapshot)
  }

  private async stopPlayback() {
    this.utterance = undefined
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      try { await NativeSpeech.stop() } catch { /* stopping is best effort during teardown */ }
    } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  }

  async dispose() {
    await this.stop()
    await this.nativeListener?.remove()
    this.nativeListener = undefined
    this.nativeReady = false
    this.nativeSetup = undefined
    this.listeners.clear()
  }
}

export const voiceController = new VoiceController()
