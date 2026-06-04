import { useEffect, useState, useRef } from 'react'
import { gql, useQuery, useSubscription, useMutation } from '@apollo/client'

// Pattern 2: Guaranteed Delivery (cursor-based backfill)
const MESSAGE_SUBSCRIPTION = gql`
  subscription MessageReceived($roomId: ID!, $after: ID) {
    messageReceived(roomId: $roomId, after: $after) {
      id
      cursor
      content
      author
      timestamp
    }
  }
`

const SEND_MESSAGE = gql`
  mutation SendMessage($roomId: ID!, $content: String!, $author: String!) {
    sendMessage(roomId: $roomId, content: $content, author: $author) {
      id
    }
  }
`

const MESSAGES_QUERY = gql`
  query Messages($roomId: ID!, $limit: Int) {
    messages(roomId: $roomId, limit: $limit) {
      id
      cursor
      content
      author
      timestamp
    }
  }
`

interface Message {
  id: string
  cursor: string
  content: string
  author: string
  timestamp: string
}

function App() {
  // Check for existing room with cursor, otherwise generate new room ID
  const [roomId] = useState(() => {
    const existingRoom = localStorage.getItem('currentRoom')
    if (existingRoom && localStorage.getItem(`cursor:${existingRoom}`)) {
      return existingRoom
    }
    return String(Math.floor(Math.random() * 10000))
  })

  // Ref tracks latest cursor (updated on each message).
  // Tracking using a ref instead of a state variable within the subscription response ensures we don't
  // get stuck in a loop where we try to resubscribe (cursor used in subscription, value of cursor 
  // updates within onData hook, attempts to resubscribe)
  const cursorRef = useRef(localStorage.getItem(`cursor:${roomId}`))
  const [cursor, setCursor] = useState(() => cursorRef.current)

  const [messages, setMessages] = useState<Message[]>([])
  const [inputValue, setInputValue] = useState('')
  const messagesEndRef = useRef<HTMLDivElement>(null)

  // Load the 50 most recent messages, older messages will not be reflected in the feed on the UI
  const { data: messageData, loading: messageLoading } = useQuery(MESSAGES_QUERY, {
    variables: { roomId, limit: 50 },
  })

  // Initialize messages and cursor from query result
  useEffect(() => {
    if (messageData?.messages?.length) {
      setMessages(messageData.messages)
      // Update cursor to latest message for subscription
      const lastMessage = messageData.messages[messageData.messages.length - 1]
      cursorRef.current = lastMessage.cursor
      setCursor(lastMessage.cursor)
      localStorage.setItem(`cursor:${roomId}`, lastMessage.cursor)
      localStorage.setItem('currentRoom', roomId)
    }
  }, [messageData, roomId])

  const { loading: subscriptionLoading, error, restart } = useSubscription(MESSAGE_SUBSCRIPTION, {
    variables: {
      roomId,
      // Only pass cursor if resuming from a previous session
      ...(cursor && { after: cursor }),
    },
    onData: ({ data }) => {
      if (data.data?.messageReceived) {
        const message = data.data.messageReceived
        // Dedupe: skip if already in messages
        setMessages(prev =>
          prev.some(m => m.id === message.id) ? prev : [...prev, message]
        )
        // Update ref and localStorage for reconnect
        cursorRef.current = message.cursor
        localStorage.setItem(`cursor:${roomId}`, message.cursor)
        localStorage.setItem('currentRoom', roomId)
      }
    },
  })

  // Auto-retry on error after 3 seconds.
  // Update cursor state from ref, then restart with fresh cursor.
  useEffect(() => {
    if (error) {
      const timer = setTimeout(() => {
        console.log('Attempting to reconnect subscription...')
        setCursor(cursorRef.current)
        restart()
      }, 3000)
      return () => clearTimeout(timer)
    }
  }, [error, restart])

  const [sendMessage, { loading: sending }] = useMutation(SEND_MESSAGE)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!inputValue.trim() || sending) return

    try {
      await sendMessage({
        variables: {
          roomId,
          content: inputValue.trim(),
          author: 'You',
        },
      })
      setInputValue('')
    } catch (err) {
      console.error('Failed to send message:', err)
    }
  }

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  return (
    <div className="container">
      <header>
        <h1>Pattern 2: Guaranteed Delivery</h1>
        <div className="room-info">
          <span>Room ID:</span>
          <code>{roomId}</code>
        </div>
        <div className="connection-status">
          {(messageLoading || subscriptionLoading) && <span className="connecting">Connecting...</span>}
          {error && <span className="error">Error: {error.message}</span>}
          {!messageLoading && !subscriptionLoading && !error && <span className="connected">Connected</span>}
        </div>
      </header>

      <main className="messages">
        {messages.length === 0 && !messageLoading && !subscriptionLoading && (
          <div className="empty">
            Mystery User will respond every 5-15 seconds.
            <br />
            Feel free to send messages anytime!
          </div>
        )}
        {messages.map(msg => (
          <div key={msg.id} className="message">
            <div className="message-header">
              <span className="author">{msg.author}</span>
              <span className="time">
                {new Date(msg.timestamp).toLocaleTimeString()}
              </span>
            </div>
            <div className="content">{msg.content}</div>
          </div>
        ))}
        <div ref={messagesEndRef} />
      </main>

      <footer className="input-area">
        <form onSubmit={handleSubmit}>
          <input
            type="text"
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder="Type a message..."
            disabled={sending}
          />
          <button type="submit" disabled={sending || !inputValue.trim()}>
            {sending ? 'Sending...' : 'Send'}
          </button>
        </form>
      </footer>
    </div>
  )
}

export default App
