import { Pool, type QueryResult } from 'pg';
import { config } from '../config/constants.ts';
import { logger } from '../utils/logger.ts';
import { runMigrations } from './migrate.ts';

class Database {
  private pool: Pool;

  constructor() {
    this.pool = new Pool({
      connectionString: config.database.url,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
    });

    this.pool.on('error', (err) => {
      logger.error('Unexpected database error', err);
    });
  }

  async query(text: string, params?: any[]): Promise<QueryResult> {
    try {
      const res = await this.pool.query(text, params);
      // Only log query details in debug mode to reduce overhead
      if (logger.isDebugEnabled && logger.isDebugEnabled()) {
        logger.debug('Executed query', { text, rows: res.rowCount });
      }
      return res;
    } catch (error) {
      logger.error('Database query error', { text, error });
      throw error;
    }
  }

  async getClient() {
    return await this.pool.connect();
  }

  async close() {
    await this.pool.end();
    logger.info('Database pool closed');
  }

  /** Apply pending db/migrations, retrying while Postgres is still starting. */
  async migrate(): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        const applied = await runMigrations(this.pool);
        logger.info(applied.length ? `Database migrations applied: ${applied.join(', ')}` : 'Database schema up to date');
        return;
      } catch (error) {
        if (attempt >= 10) throw error;
        logger.warn(`Database not ready (${(error as Error).message}), retrying in 3 s`);
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
  }

  // Health check
  async healthCheck(): Promise<boolean> {
    try {
      await this.query('SELECT 1');
      return true;
    } catch (error) {
      logger.error('Database health check failed', error);
      return false;
    }
  }
}

export const db = new Database();
