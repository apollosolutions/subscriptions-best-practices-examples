import type Database from 'better-sqlite3';
import type { ChatMessage } from './types.js';

/**
 * Data access layer for the events table.
 */
export class EventStore {
  constructor(private db: Database.Database) {}

  /**
   * Get recent messages for a room in chronological order.
   */
  getRecentMessages(roomId: string, limit: number = 50): Array<ChatMessage & { cursor: string }> {
    const selectMessages = this.db.prepare(`
      SELECT cursor, id, room_id as roomId, content, author, timestamp
      FROM events
      WHERE room_id = ?
      ORDER BY cursor DESC
      LIMIT ?
    `);

    const rows = selectMessages.all(roomId, limit) as Array<{
      cursor: number;
      id: string;
      roomId: string;
      content: string;
      author: string;
      timestamp: string;
    }>;

    // Reverse to get chronological order (oldest first)
    return rows.reverse().map(row => ({
      id: row.id,
      roomId: row.roomId,
      content: row.content,
      author: row.author,
      timestamp: row.timestamp,
      cursor: String(row.cursor),
    }));
  }

  /**
   * Insert a new message and return it with the assigned cursor.
   */
  insertMessage(message: Omit<ChatMessage, 'cursor'>): ChatMessage & { cursor: string } {
    const insertEvent = this.db.prepare(`
      INSERT INTO events (id, room_id, content, author, timestamp)
      VALUES (?, ?, ?, ?, ?)
    `);

    const result = insertEvent.run(
      message.id,
      message.roomId,
      message.content,
      message.author,
      message.timestamp
    );

    return {
      ...message,
      cursor: String(result.lastInsertRowid),
    };
  }
}
