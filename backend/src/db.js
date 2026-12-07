const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

/**
 * Initialize PostgreSQL schema and migrate auth/OAuth tables safely.
 */
async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email VARCHAR(254),
      name VARCHAR(100),
      username VARCHAR(100) NOT NULL,
      password_hash TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(254);
    ALTER TABLE users ADD COLUMN IF NOT EXISTS name VARCHAR(100);
    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_username_key;
    DELETE FROM users WHERE email IS NULL OR username = 'zenuser';
    ALTER TABLE users ALTER COLUMN email SET NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_idx ON users (LOWER(email));

    CREATE TABLE IF NOT EXISTS pending_signups (
      email VARCHAR(254) PRIMARY KEY,
      name VARCHAR(100),
      password_hash TEXT NOT NULL,
      token_hash VARCHAR(64) NOT NULL,
      token_expires_at TIMESTAMPTZ NOT NULL,
      pending_expires_at TIMESTAMPTZ NOT NULL,
      last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      send_count INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS oauth_accounts (
      id SERIAL PRIMARY KEY,
      provider VARCHAR(20) NOT NULL,
      provider_user_id VARCHAR(255) NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (provider, provider_user_id)
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash VARCHAR(64) UNIQUE NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS refresh_tokens_user_id_idx ON refresh_tokens (user_id);

    CREATE TABLE IF NOT EXISTS task_boards (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(120) NOT NULL,
      color VARCHAR(32) NOT NULL DEFAULT '#FFFFFF',
      highlighted BOOLEAN NOT NULL DEFAULT FALSE,
      card_size VARCHAR(16) NOT NULL DEFAULT 'md',
      card_scale DOUBLE PRECISION NOT NULL DEFAULT 1.0,
      spotlight_scale DOUBLE PRECISION NOT NULL DEFAULT 1.0,
      home_x DOUBLE PRECISION,
      home_y DOUBLE PRECISION,
      spotlight_x DOUBLE PRECISION,
      spotlight_y DOUBLE PRECISION,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS highlighted BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS card_size VARCHAR(16) NOT NULL DEFAULT 'md';
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS card_scale DOUBLE PRECISION NOT NULL DEFAULT 1.0;
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS spotlight_scale DOUBLE PRECISION NOT NULL DEFAULT 1.0;
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS home_x DOUBLE PRECISION;
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS home_y DOUBLE PRECISION;
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS spotlight_x DOUBLE PRECISION;
    ALTER TABLE task_boards ADD COLUMN IF NOT EXISTS spotlight_y DOUBLE PRECISION;

    CREATE TABLE IF NOT EXISTS projects (
      id SERIAL PRIMARY KEY,
      board_id INTEGER NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name VARCHAR(160) NOT NULL,
      description TEXT DEFAULT '',
      highlighted BOOLEAN NOT NULL DEFAULT FALSE,
      card_size VARCHAR(16) NOT NULL DEFAULT 'md',
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE projects ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS highlighted BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS card_size VARCHAR(16) NOT NULL DEFAULT 'md';

    CREATE TABLE IF NOT EXISTS tasks (
      id SERIAL PRIMARY KEY,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      scheduled_date VARCHAR(10),
      scheduled_time VARCHAR(5),
      scheduled_duration_minutes INTEGER,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scheduled_date VARCHAR(10);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scheduled_time VARCHAR(5);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS scheduled_duration_minutes INTEGER;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE tasks ALTER COLUMN scheduled_duration_minutes DROP NOT NULL;
    ALTER TABLE tasks ALTER COLUMN scheduled_duration_minutes DROP DEFAULT;

    CREATE TABLE IF NOT EXISTS subtasks (
      id SERIAL PRIMARY KEY,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title VARCHAR(200) NOT NULL,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      time_spent_seconds INTEGER NOT NULL DEFAULT 0,
      scheduled_date VARCHAR(10),
      scheduled_time VARCHAR(5),
      scheduled_duration_minutes INTEGER,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS scheduled_date VARCHAR(10);
    ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS scheduled_time VARCHAR(5);
    ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS scheduled_duration_minutes INTEGER;
    ALTER TABLE subtasks ADD COLUMN IF NOT EXISTS position INTEGER NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS focus_sessions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      board_id INTEGER REFERENCES task_boards(id) ON DELETE SET NULL,
      project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
      task_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
      subtask_id INTEGER REFERENCES subtasks(id) ON DELETE SET NULL,
      task_title VARCHAR(200) NOT NULL DEFAULT 'Focus Session',
      subtask_title VARCHAR(200),
      project_name VARCHAR(160) DEFAULT '',
      board_name VARCHAR(120) DEFAULT '',
      board_color VARCHAR(32) NOT NULL DEFAULT '#FFFFFF',
      mode VARCHAR(20) NOT NULL DEFAULT 'pomodoro',
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      ended_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      session_date VARCHAR(10) NOT NULL
    );
    CREATE INDEX IF NOT EXISTS focus_sessions_user_date_idx ON focus_sessions (user_id, session_date);

    CREATE TABLE IF NOT EXISTS monthly_targets (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      board_id INTEGER NOT NULL REFERENCES task_boards(id) ON DELETE CASCADE,
      month_key VARCHAR(7) NOT NULL,
      title VARCHAR(200) NOT NULL,
      completed BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, board_id, month_key)
    );
    ALTER TABLE monthly_targets ADD COLUMN IF NOT EXISTS completed BOOLEAN NOT NULL DEFAULT FALSE;
    CREATE INDEX IF NOT EXISTS monthly_targets_user_month_idx ON monthly_targets (user_id, month_key);

    CREATE TABLE IF NOT EXISTS monthly_target_items (
      id SERIAL PRIMARY KEY,
      target_id INTEGER NOT NULL REFERENCES monthly_targets(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      task_id INTEGER REFERENCES tasks(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      CHECK ((project_id IS NOT NULL AND task_id IS NULL) OR (project_id IS NULL AND task_id IS NOT NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS monthly_target_items_target_project_idx
      ON monthly_target_items (target_id, project_id) WHERE project_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS monthly_target_items_target_task_idx
      ON monthly_target_items (target_id, task_id) WHERE task_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS monthly_target_items_target_idx ON monthly_target_items (target_id);

    CREATE TABLE IF NOT EXISTS calendar_timeblocks (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label VARCHAR(120) NOT NULL,
      color VARCHAR(32) NOT NULL DEFAULT '#38BDF8',
      scope VARCHAR(10) NOT NULL DEFAULT 'day',
      start_date VARCHAR(10) NOT NULL,
      end_date VARCHAR(10) NOT NULL,
      start_time VARCHAR(5),
      end_time VARCHAR(5),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
    ALTER TABLE calendar_timeblocks ADD COLUMN IF NOT EXISTS scope VARCHAR(10) NOT NULL DEFAULT 'day';
    CREATE INDEX IF NOT EXISTS calendar_timeblocks_user_dates_idx
      ON calendar_timeblocks (user_id, start_date, end_date);
  `);
}

module.exports = {
  pool,
  initDb,
};
