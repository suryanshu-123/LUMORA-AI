import React from 'react'

interface ChatUIProps {
  conversations: { id: string; title: string }[]
  activeConversationId: string
  messages: { id: string; role: 'user' | 'ai' | 'error'; text: string }[]
  input: string
  setInput: React.Dispatch<React.SetStateAction<string>>
  sendMessage: () => void
  startNewChat: () => void
  selectConversation: (id: string) => void
  isLoading: boolean
  isListening: boolean
  voiceError: string
  toggleListening: () => void
  speakResponse: (text: string) => void
  isMuted: boolean
  setIsMuted: React.Dispatch<React.SetStateAction<boolean>>
  autoSpeak: boolean
  setAutoSpeak: React.Dispatch<React.SetStateAction<boolean>>
  speechState: 'idle' | 'speaking' | 'paused'
  pauseSpeech: () => void
  resumeSpeech: () => void
  stopSpeech: () => void
}

const ChatUI: React.FC<ChatUIProps> = ({
  conversations,
  activeConversationId,
  messages,
  input,
  setInput,
  sendMessage,
  startNewChat,
  selectConversation,
  isLoading,
  isListening,
  voiceError,
  toggleListening,
  speakResponse,
  isMuted,
  setIsMuted,
  autoSpeak,
  setAutoSpeak,
  speechState,
  pauseSpeech,
  resumeSpeech,
  stopSpeech,
}) => {
  // Handle input change
  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value)
  }

  // Handle send button click
  const handleSend = () => {
    sendMessage()
  }

  // Handle keypress - send on Enter
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      sendMessage()
    }
  }

  return (
    <div className="chat-container">
      {/* Header */}
      <header className="chat-header">
        <div className="logo">
          <span>LUMORA</span>
        </div>
        <div className="header-title">
          <span>LUMORA AI</span>
          <span className="tagline">Your Intelligence. Your World.</span>
        </div>
        <nav className="conversation-controls" aria-label="Conversations">
          <select
            aria-label="Load conversation"
            value={activeConversationId}
            onChange={(event) => selectConversation(event.target.value)}
            disabled={isLoading}
          >
            {conversations.map((conversation) => (
              <option key={conversation.id} value={conversation.id}>
                {conversation.title}
              </option>
            ))}
          </select>
          <button className="new-chat-button" onClick={startNewChat} disabled={isLoading}>
            New chat
          </button>
        </nav>
      </header>

      {/* Messages area */}
      <main className="messages-area">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`message ${msg.role === 'error' ? 'ai error-message' : `${msg.role}-message`}`}
            style={{ animation: 'messageIn 0.3s ease-out forwards' }}
          >
            <div className="message-avatar">
              {msg.role === 'error' ? '!' : msg.role[0]}
            </div>
            <div className="message-bubble">
              {msg.text}
              {msg.role === 'ai' && (
                <div className="voice-response-controls" aria-label="Voice response controls">
                  <button onClick={() => speakResponse(msg.text)} disabled={isMuted} aria-label="Play response">Play</button>
                  {speechState === 'paused' ? (
                    <button onClick={resumeSpeech} aria-label="Resume response">Resume</button>
                  ) : (
                    <button onClick={pauseSpeech} disabled={speechState !== 'speaking'} aria-label="Pause response">Pause</button>
                  )}
                  <button onClick={stopSpeech} disabled={speechState === 'idle'} aria-label="Stop response">Stop</button>
                </div>
              )}
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="message ai-message" style={{ animation: 'messageIn 0.3s ease forwards' }}>
            <div className="message-avatar">AI</div>
            <div className="message-bubble loading-bubble">
              <div className="spinner" />
              Thinking...
            </div>
          </div>
        )}
      </main>

      {/* Input area */}
      <div className="voice-options">
        <label>
          <input type="checkbox" checked={autoSpeak} onChange={(event) => setAutoSpeak(event.target.checked)} />
          Speak AI replies automatically
        </label>
        <button
          type="button"
          className="mute-button"
          onClick={() => {
            if (!isMuted) stopSpeech()
            setIsMuted((muted) => !muted)
          }}
          aria-pressed={isMuted}
        >
          {isMuted ? 'Unmute voice' : 'Mute voice'}
        </button>
      </div>
      {isListening && (
        <div className="voice-listening-status" role="status" aria-live="polite">
          <span className="listening-indicator" /> Listening… speak now or tap the microphone to stop.
        </div>
      )}
      {voiceError && <div className="voice-error" role="status">{voiceError}</div>}
      <footer className="input-area">
        <textarea
          placeholder="Type a message..."
          value={input}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          className="chat-input"
          rows={1}
          disabled={isLoading}
        />
        <button
          type="button"
          className={`microphone-button${isListening ? ' listening' : ''}`}
          onClick={toggleListening}
          disabled={isLoading}
          aria-label={isListening ? 'Stop voice input' : 'Start voice input'}
          aria-pressed={isListening}
          title={isListening ? 'Stop listening' : 'Start voice input'}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.93V21h2v-3.07A7 7 0 0 0 19 11h-2Z" />
          </svg>
        </button>
        <button
          onClick={handleSend}
          className="send-button"
          disabled={isLoading || !input.trim()}
        >
          Send
        </button>
      </footer>
    </div>
  )
}

export default ChatUI
