/**
 * Chat message
 */
export interface ChatMessage {
  id: string;
  roomId: string;
  content: string;
  author: string;
  timestamp: string;
}
