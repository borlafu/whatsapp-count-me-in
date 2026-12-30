import type { DatabaseManager } from '../Database.js';
import type { EventService } from '../EventService.js';

/** What every command handler works with. */
export interface Deps {
  eventService: EventService;
  db: DatabaseManager;
  contactNames: Map<string, string>;
}
