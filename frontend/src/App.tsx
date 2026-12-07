import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { Device } from '@capacitor/device'
import ChatUI from './components/ChatUI'
import LoginScreen from './components/LoginScreen'
import { getIdToken, observeAuth, signInWithGoogle, signOut, type AuthUser } from './firebaseAuth'
import { openLocalNetworkAppSettings, requestLocalNetworkPermission } from './localNetworkPermission'
import { voiceController } from './voiceController'

type Message = { id: string; role: 'user' | 'ai' | 'error'; text: string }
type Conversation = {
  id: string
  title: string
  messages: Message[]
  updatedAt: number
}

type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } }
type SpeechRecognitionLike = {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: Event & { resultIndex: number; results: ArrayLike<SpeechRecognitionResultLike> }) => void) | null
  onerror: ((event: Event & { error: string }) => void) | null
  onstart: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}
type SpeechRecognitionConstructor = new () => SpeechRecognitionLike

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor
    webkitSpeechRecognition?: SpeechRecognitionConstructor
  }
}

const CONVERSATIONS_KEY = 'lumora-conversations'
const ACTIVE_CONVERSATION_KEY = 'lumora-active-conversation'
const LEGACY_MIGRATION_KEY = 'lumora-conversations-migrated-to-user'
async function getApiBaseUrl(): Promise<string> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const { isVirtual } = await Device.getInfo()
    return isVirtual ? 'http://10.0.2.2:8000' : 'http://127.0.0.1:8000'
  }
  return 'http://localhost:8000'
}

function createConversation(): Conversation {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title: 'New chat',
    messages: [],
    updatedAt: Date.now(),
  }
}

function loadConversations(key: string): Conversation[] {
  try {
    const saved = localStorage.getItem(key)
    if (!saved) return [createConversation()]
    const parsed: unknown = JSON.parse(saved)
    if (
      Array.isArray(parsed) &&
      parsed.every((conversation) =>
        conversation &&
        typeof conversation.id === 'string' &&
        typeof conversation.title === 'string' &&
        Array.isArray(conversation.messages),
      )
    ) {
      return parsed as Conversation[]
    }
  } catch (error) {
    console.warn('Could not load saved LUMORA conversations:', error)
  }
  return [createConversation()]
}

function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState('')
  const [authBusy, setAuthBusy] = useState(false)
  const [loadedUid, setLoadedUid] = useState('')
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeConversationId, setActiveConversationId] = useState('')
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [requestError, setRequestError] = useState('')
  const [localNetworkPermissionDenied, setLocalNetworkPermissionDenied] = useState(false)
  const [isListening, setIsListening] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [autoSpeak, setAutoSpeak] = useState(false)
  const autoSpeakRef = useRef(false)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const currentUidRef = useRef<string | null>(null)
  const voiceSnapshot = useSyncExternalStore(voiceController.subscribe, voiceController.getSnapshot, voiceController.getSnapshot)
  const speechState = voiceSnapshot.state

  useEffect(() => {
    let disposed = false
    let unsubscribe: (() => void) | undefined
    void observeAuth((user) => {
      if (disposed) return
      currentUidRef.current = user?.uid ?? null
      setAuthUser(user)
      setAuthLoading(false)
      setLoadedUid('')
      setInput('')
      setRequestError('')
      setIsLoading(false)
      if (!user) {
        setConversations([])
        setActiveConversationId('')
        return
      }
      const userConversationsKey = `${CONVERSATIONS_KEY}:${user.uid}`
      const userActiveKey = `${ACTIVE_CONVERSATION_KEY}:${user.uid}`
      const userAutoSpeakKey = `lumora-auto-speak:${user.uid}`
      try {
        const shouldMigrateLegacy = !localStorage.getItem(LEGACY_MIGRATION_KEY)
        if (shouldMigrateLegacy) {
          const legacy = localStorage.getItem(CONVERSATIONS_KEY)
          if (legacy && !localStorage.getItem(userConversationsKey)) {
            localStorage.setItem(userConversationsKey, legacy)
            const legacyActive = localStorage.getItem(ACTIVE_CONVERSATION_KEY)
            if (legacyActive) localStorage.setItem(userActiveKey, legacyActive)
          }
          const legacyAutoSpeak = localStorage.getItem('lumora-auto-speak')
          if (legacyAutoSpeak !== null && !localStorage.getItem(userAutoSpeakKey)) {
            localStorage.setItem(userAutoSpeakKey, legacyAutoSpeak)
          }
          localStorage.setItem(LEGACY_MIGRATION_KEY, user.uid)
        }
        const nextConversations = loadConversations(userConversationsKey)
        setConversations(nextConversations)
        setActiveConversationId(localStorage.getItem(userActiveKey) ?? nextConversations[0]?.id ?? '')
        const voicePreferenceKey = `lumora-ai-voice:${user.uid}`
        const savedVoicePreference = localStorage.getItem(voicePreferenceKey)
        const initialVoicePreference = savedVoicePreference === null
          ? localStorage.getItem(userAutoSpeakKey) === 'true'
          : savedVoicePreference === 'true'
        autoSpeakRef.current = initialVoicePreference
        setAutoSpeak(initialVoicePreference)
        setLoadedUid(user.uid)
      } catch {
        setAuthError('Could not load this account’s saved conversations from this device.')
      }
    }).then((stop) => {
      if (disposed) stop()
      else unsubscribe = stop
    }).catch(() => {
      if (!disposed) {
        setAuthLoading(false)
        setAuthError('Could not restore your sign-in session. Check your connection and try again.')
      }
    })
    return () => { disposed = true; unsubscribe?.() }
  }, [])

  const handleGoogleSignIn = async () => {
    setAuthBusy(true)
    setAuthError('')
    try {
      await signInWithGoogle()
    } catch (error) {
      const code = (error as { code?: string })?.code ?? ''
      const message = error instanceof Error ? error.message : ''
      if (code.includes('cancel') || code.includes('popup-closed')) setAuthError('Sign-in was cancelled.')
      else setAuthError(message || 'Google sign-in failed. Check your connection and try again.')
    } finally {
      setAuthBusy(false)
    }
  }

  const handleSignOut = async () => {
    setAuthBusy(true)
    setAuthError('')
    try { await signOut() }
    catch { setAuthError('Could not sign out. Please try again.') }
    finally { setAuthBusy(false) }
  }

  useEffect(() => {
    if (!loadedUid || authUser?.uid !== loadedUid) return
    localStorage.setItem(`lumora-ai-voice:${loadedUid}`, String(autoSpeak))
    localStorage.setItem(`lumora-auto-speak:${loadedUid}`, String(autoSpeak))
  }, [autoSpeak, loadedUid, authUser?.uid])

  useEffect(() => () => {
    recognitionRef.current?.stop()
    void voiceController.stop()
  }, [])

  const setAiVoiceEnabled = (enabled: boolean) => {
    autoSpeakRef.current = enabled
    setAutoSpeak(enabled)
    if (!enabled) void voiceController.stop()
  }

  const speakResponse = (text: string, messageId: string) => {
    void voiceController.speak(text, messageId)
  }

  const toggleListening = () => {
    if (recognitionRef.current) {
      recognitionRef.current.stop()
      recognitionRef.current = null
      setIsListening(false)
      return
    }

    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition
    if (!Recognition) {
      setVoiceError('Speech recognition is not supported in this browser.')
      return
    }

    setVoiceError('')
    const recognition = new Recognition()
    const startingText = input.trim()
    let receivedSpeech = false
    recognition.continuous = false
    recognition.interimResults = true
    recognition.lang = navigator.language || 'en-US'
    recognition.onstart = () => {
      setIsListening(true)
      setVoiceError('')
    }
    recognition.onresult = (event) => {
      receivedSpeech = true
      const transcript = Array.from(event.results)
        .map((result) => result[0].transcript)
        .join(' ')
        .trim()
      setInput([startingText, transcript].filter(Boolean).join(' '))
    }
    recognition.onerror = (event) => {
      const errorMessages: Record<string, string> = {
        'not-allowed': 'Microphone permission is blocked. Allow microphone access for localhost:5174 in Chrome site settings.',
        'service-not-allowed': 'Chrome blocked its speech recognition service. Check microphone and speech service permissions.',
        'no-speech': 'No speech detected. Tap the microphone and speak clearly.',
        network: 'Speech recognition could not reach the browser speech service. Check your internet connection and try again.',
        'audio-capture': 'No microphone was detected. Check that a microphone is connected and enabled.',
        aborted: 'Speech recognition was stopped.',
      }
      setVoiceError(errorMessages[event.error] ?? `Speech recognition failed (${event.error}). Try again.`)
      setIsListening(false)
      recognitionRef.current = null
    }
    recognition.onend = () => {
      const endedWithoutSpeech = recognitionRef.current === recognition && !receivedSpeech
      setIsListening(false)
      if (endedWithoutSpeech) {
        setVoiceError('Listening stopped without detecting speech. Tap the microphone and speak clearly.')
      }
      if (recognitionRef.current === recognition) recognitionRef.current = null
    }
    recognitionRef.current = recognition
    try {
      recognition.start()
      setIsListening(true)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      setVoiceError(
        message.includes('already started')
          ? 'Speech recognition is already active. Tap the microphone to stop it.'
          : `Could not start speech recognition${message ? `: ${message}` : '.'}`,
      )
      recognitionRef.current = null
    }
  }

  const pauseSpeech = () => { void voiceController.pause() }
  const resumeSpeech = () => { void voiceController.resume() }
  const stopSpeech = () => { void voiceController.stop() }

  useEffect(() => {
    if (!loadedUid || authUser?.uid !== loadedUid) return
    localStorage.setItem(`${CONVERSATIONS_KEY}:${loadedUid}`, JSON.stringify(conversations))
  }, [conversations, loadedUid, authUser?.uid])

  useEffect(() => {
    if (!loadedUid || authUser?.uid !== loadedUid) return
    if (!conversations.some((conversation) => conversation.id === activeConversationId)) {
      setActiveConversationId(conversations[0]?.id ?? '')
      return
    }
    localStorage.setItem(`${ACTIVE_CONVERSATION_KEY}:${loadedUid}`, activeConversationId)
  }, [activeConversationId, conversations, loadedUid, authUser?.uid])

  const activeConversation =
    conversations.find((conversation) => conversation.id === activeConversationId) ?? conversations[0]
  const visibleMessages = [
    ...(activeConversation?.messages ?? []),
    ...(requestError ? [{ id: 'request-error', role: 'error' as const, text: requestError }] : []),
  ]

  const startNewChat = () => {
    const conversation = createConversation()
    setConversations((previous) => [conversation, ...previous])
    setActiveConversationId(conversation.id)
    setInput('')
    setRequestError('')
    setLocalNetworkPermissionDenied(false)
  }

  const sendMessage = async () => {
    const text = input.trim()
    if (!text || !activeConversation || isLoading) return

    const conversationId = activeConversation.id
    const ownerUid = authUser?.uid
    if (!ownerUid || currentUidRef.current !== ownerUid) return
    setRequestError('')
    setIsLoading(true)

    try {
      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        let permissionGranted = false
        try {
          permissionGranted = await requestLocalNetworkPermission()
        } catch {
          permissionGranted = false
        }
        if (!permissionGranted) {
          setLocalNetworkPermissionDenied(true)
          setRequestError(
            'LUMORA AI needs Nearby devices access to connect to your laptop over Wi-Fi. Your message is still in the input. Allow access and try again.',
          )
          return
        }
      }

      setLocalNetworkPermissionDenied(false)
      const userMessage: Message = { id: `${Date.now()}-user`, role: 'user', text }
      const updatedMessages = [...activeConversation.messages, userMessage]
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                title: conversation.messages.length ? conversation.title : text.slice(0, 42),
                messages: updatedMessages,
                updatedAt: Date.now(),
              }
            : conversation,
        ),
      )
      setInput('')

      const requestData = {
        conversation_id: conversationId,
        messages: updatedMessages
          .filter((message) => message.role === 'user' || message.role === 'ai')
          .map((message) => ({
            role: message.role === 'ai' ? 'assistant' : 'user',
            content: message.text,
          })),
      }
      const apiBaseUrl = await getApiBaseUrl()
      let data: { conversation_id: string; response: string }

      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        const response = await CapacitorHttp.post({
          url: `${apiBaseUrl}/api/chat`,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getIdToken()}` },
          data: requestData,
          connectTimeout: 15000,
          readTimeout: 240000,
        })

        if (response.status < 200 || response.status >= 300) {
          const detail = response.data?.detail
          throw new Error(typeof detail === 'string' ? detail : `Backend error (${response.status})`)
        }
        data = response.data as { conversation_id: string; response: string }
      } else {
        const response = await fetch(`${apiBaseUrl}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getIdToken()}` },
          body: JSON.stringify(requestData),
        })

        if (!response.ok) {
          const errorData = await response.json().catch(() => null)
          const detail = errorData?.detail
          throw new Error(typeof detail === 'string' ? detail : `Backend error (${response.status})`)
        }
        data = await response.json()
      }

      if (data.conversation_id !== conversationId) {
        throw new Error('The response belongs to a different conversation.')
      }
      if (currentUidRef.current !== ownerUid) return
      const assistantMessage: Message = {
        id: `${Date.now()}-assistant`,
        role: 'ai',
        text: data.response,
      }
      if (autoSpeakRef.current) speakResponse(data.response, assistantMessage.id)
      setConversations((previous) =>
        previous.map((conversation) =>
          conversation.id === conversationId
            ? {
                ...conversation,
                messages: [...conversation.messages, assistantMessage],
                updatedAt: Date.now(),
              }
            : conversation,
        ),
      )
    } catch (error) {
      if (currentUidRef.current === ownerUid) {
        console.error('Error fetching AI response:', error)
        setRequestError(error instanceof Error ? error.message : 'Unknown error')
      }
    } finally {
      setIsLoading(false)
    }
  }

  const retryLocalNetworkPermission = async () => {
    setIsLoading(true)
    try {
      const granted = await requestLocalNetworkPermission()
      setLocalNetworkPermissionDenied(!granted)
      setRequestError(
        granted
          ? ''
          : 'LUMORA AI still needs Nearby devices access. You can try again or open app settings to allow it.',
      )
    } catch {
      setLocalNetworkPermissionDenied(true)
      setRequestError('Could not request Nearby devices access. Open app settings and allow local network access.')
    } finally {
      setIsLoading(false)
    }
  }

  const openLocalNetworkSettings = async () => {
    try {
      await openLocalNetworkAppSettings()
    } catch {
      setRequestError('Could not open app settings. Open LUMORA AI permissions from Android Settings.')
    }
  }

  if (authLoading || (authUser && loadedUid !== authUser.uid)) {
    return <div className="auth-loading" role="status">Restoring your LUMORA AI session…</div>
  }
  if (!authUser) return <LoginScreen onGoogleSignIn={handleGoogleSignIn} busy={authBusy} error={authError} />

  return (
    <div className="app-container">
      <ChatUI
        conversations={conversations}
        activeConversationId={activeConversation?.id ?? ''}
        messages={visibleMessages}
        input={input}
        setInput={setInput}
        sendMessage={sendMessage}
        startNewChat={startNewChat}
        selectConversation={(id) => {
          setRequestError('')
          setActiveConversationId(id)
          setInput('')
        }}
        isLoading={isLoading}
        isListening={isListening}
        toggleListening={toggleListening}
        speakResponse={speakResponse}
        autoSpeak={autoSpeak}
        setAutoSpeak={setAiVoiceEnabled}
        speechState={speechState}
        speechMessageId={voiceSnapshot.messageId}
        voiceError={voiceSnapshot.error || voiceError}
        pauseSpeech={pauseSpeech}
        resumeSpeech={resumeSpeech}
        stopSpeech={stopSpeech}
        localNetworkPermissionDenied={localNetworkPermissionDenied}
        retryLocalNetworkPermission={retryLocalNetworkPermission}
        openLocalNetworkSettings={openLocalNetworkSettings}
        onSignOut={handleSignOut}
        signingOut={authBusy}
        userName={authUser.displayName}
      />
    </div>
  )
}

export default App
