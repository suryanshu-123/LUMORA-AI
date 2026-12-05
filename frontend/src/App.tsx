import React, { useEffect, useRef, useState } from 'react'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import ChatUI from './components/ChatUI'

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
const API_BASE_URL =
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
    ? 'http://10.0.2.2:8000'
    : 'http://localhost:8000'

function createConversation(): Conversation {
  return {
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title: 'New chat',
    messages: [],
    updatedAt: Date.now(),
  }
}

function loadConversations(): Conversation[] {
  try {
    const saved = localStorage.getItem(CONVERSATIONS_KEY)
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
  const [conversations, setConversations] = useState<Conversation[]>(loadConversations)
  const [activeConversationId, setActiveConversationId] = useState(
    () => localStorage.getItem(ACTIVE_CONVERSATION_KEY) ?? '',
  )
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const [requestError, setRequestError] = useState('')
  const [isListening, setIsListening] = useState(false)
  const [voiceError, setVoiceError] = useState('')
  const [isMuted, setIsMuted] = useState(false)
  const [autoSpeak, setAutoSpeak] = useState(
    () => localStorage.getItem('lumora-auto-speak') === 'true',
  )
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const [speechState, setSpeechState] = useState<'idle' | 'speaking' | 'paused'>('idle')

  useEffect(() => {
    localStorage.setItem('lumora-auto-speak', String(autoSpeak))
  }, [autoSpeak])

  useEffect(() => () => {
    recognitionRef.current?.stop()
    window.speechSynthesis?.cancel()
  }, [])

  const speakResponse = (text: string) => {
    if (isMuted || !('speechSynthesis' in window)) return
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.onstart = () => {
      setSpeechState('speaking')
    }
    utterance.onend = utterance.onerror = () => {
      setSpeechState('idle')
    }
    window.speechSynthesis.speak(utterance)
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

  const pauseSpeech = () => {
    window.speechSynthesis.pause()
    setSpeechState('paused')
  }

  const resumeSpeech = () => {
    window.speechSynthesis.resume()
    setSpeechState('speaking')
  }

  const stopSpeech = () => {
    window.speechSynthesis.cancel()
    setSpeechState('idle')
  }

  useEffect(() => {
    localStorage.setItem(CONVERSATIONS_KEY, JSON.stringify(conversations))
  }, [conversations])

  useEffect(() => {
    if (!conversations.some((conversation) => conversation.id === activeConversationId)) {
      setActiveConversationId(conversations[0]?.id ?? '')
      return
    }
    localStorage.setItem(ACTIVE_CONVERSATION_KEY, activeConversationId)
  }, [activeConversationId, conversations])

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
  }

  const sendMessage = async () => {
    const text = input.trim()
    if (!text || !activeConversation || isLoading) return

    const conversationId = activeConversation.id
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
    setRequestError('')
    setIsLoading(true)

    try {
      const requestData = {
        conversation_id: conversationId,
        messages: updatedMessages
          .filter((message) => message.role === 'user' || message.role === 'ai')
          .map((message) => ({
            role: message.role === 'ai' ? 'assistant' : 'user',
            content: message.text,
          })),
      }
      let data: { conversation_id: string; response: string }

      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        const response = await CapacitorHttp.post({
          url: `${API_BASE_URL}/api/chat`,
          headers: { 'Content-Type': 'application/json' },
          data: requestData,
          connectTimeout: 15000,
          readTimeout: 120000,
        })

        if (response.status < 200 || response.status >= 300) {
          const detail = response.data?.detail
          throw new Error(typeof detail === 'string' ? detail : `Backend error (${response.status})`)
        }
        data = response.data as { conversation_id: string; response: string }
      } else {
        const response = await fetch(`${API_BASE_URL}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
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
      const assistantMessage: Message = {
        id: `${Date.now()}-assistant`,
        role: 'ai',
        text: data.response,
      }
      if (autoSpeak && !isMuted) speakResponse(data.response)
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
      console.error('Error fetching AI response:', error)
      setRequestError(error instanceof Error ? error.message : 'Unknown error')
    } finally {
      setIsLoading(false)
    }
  }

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
        voiceError={voiceError}
        toggleListening={toggleListening}
        speakResponse={speakResponse}
        isMuted={isMuted}
        setIsMuted={setIsMuted}
        autoSpeak={autoSpeak}
        setAutoSpeak={setAutoSpeak}
        speechState={speechState}
        pauseSpeech={pauseSpeech}
        resumeSpeech={resumeSpeech}
        stopSpeech={stopSpeech}
      />
    </div>
  )
}

export default App
