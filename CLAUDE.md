# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository Overview

A Discord music streaming bot built for self-hosted deployment on homeservers with Docker. The bot uses TypeScript (Node.js 26) with Lavalink v4 for high-quality audio streaming from multiple platforms.

**Main Technologies:**
- **Bot**: TypeScript 7, discord.js v14.28, Node.js 26
- **Music**: Lavalink v4 for audio streaming (YouTube, Spotify, SoundCloud, Bandcamp, Twitch)
- **Infrastructure**: PostgreSQL 18, Docker Compose

## Architecture

### Service Communication Pattern

```
Discord Bot (TypeScript)
├── Music: WebSocket → Lavalink (port 2333)
└── Data: PostgreSQL
```

All services communicate via internal Docker network. No ports exposed to host by default.

### Key Architectural Patterns

1. **Singleton Music Player** ([bot/src/services/music/player.ts](bot/src/services/music/player.ts))
   - Created via `initializeMusicPlayer(client)` in [bot/src/index.ts](bot/src/index.ts) after bot ready event
   - Must call `initialize()` after bot is ready to set up Lavalink connection
   - Uses Lavalink client library for all audio streaming
   - Per-guild players managed by Lavalink's LavalinkManager

2. **Command Architecture**
   - Commands separated into `admin/` and `user/` directories
   - Music admin commands in [bot/src/commands/admin/music-admin.ts](bot/src/commands/admin/music-admin.ts)
   - Music user commands in [bot/src/commands/user/music.ts](bot/src/commands/user/music.ts)
   - Interaction handler in [bot/src/handlers/interactionHandler.ts](bot/src/handlers/interactionHandler.ts)
   - Permission middleware in [bot/src/middleware/permissions.ts](bot/src/middleware/permissions.ts)

3. **Database Schema** ([bot/db/migrations/](bot/db/migrations/), applied by [migrate.ts](bot/src/database/migrate.ts) on startup)
   - Music-related tables: music_channels, music_history, user_playlists, playlist_tracks
   - Guild-specific configurations with triggers for `updated_at` timestamps
   - Performance indexes on frequent lookup patterns (guild_id, channel_id, enabled)

## Development Commands

### Docker Compose Workflow

```bash
# Standard deployment
docker compose up -d

# View logs
docker compose logs -f discord-bot
docker compose logs -f lavalink

# Apply code or slash command changes (commands are re-registered per guild on startup)
docker compose up -d --build discord-bot

# Rebuild after dependency changes
docker compose up -d --build discord-bot

# Stop all services
docker compose down
```

### Bot Development (TypeScript)

```bash
cd bot/

# Install dependencies
npm install

# Type-check only (no output)
npm run typecheck

# Compile src/ to dist/ (what the Docker image runs: node dist/index.js)
npm run build

# Development mode: Node runs src/index.ts directly and restarts on changes
npm run dev
```

The bot is an ES module. Production runs the compiled `dist/` because Node's built-in
TypeScript type stripping keeps about 14–19 MB extra resident memory for the process lifetime;
it is only used for `npm run dev`. That requires source that Node can run as-is (enforced by
`tsconfig.json`):

- Relative imports use the `.ts` extension (`import { db } from '../database/client.ts'`); `tsc` rewrites them to `.js` in `dist/`
- Type-only imports use `import type` / `{ type X }`
- No `enum`, `namespace` or constructor parameter properties — use `as const` objects (see `LoopMode` in [queue.ts](bot/src/services/music/queue.ts))

### Database Operations

```bash
# Connect to PostgreSQL
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

# Run manual query
docker compose exec db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  -c "SELECT * FROM music_channels;"

```

### Lavalink Operations

```bash
# Check Lavalink health
curl -H "Authorization: youshallnotpass" http://localhost:2333/version

# View Lavalink logs
docker compose logs -f lavalink

# Lavalink configuration
# Edit: lavalink/application.yml
```

## Configuration

### Environment Variables Priority

1. **Required Core Variables** (must be set in `.env`):
   - `DISCORD_TOKEN` - Discord bot token
   - `DISCORD_CLIENT_ID` - Discord application ID
   - `POSTGRES_PASSWORD` - Database password

2. **Optional Platform APIs**:
   - `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` - For better Spotify handling
   - `YOUTUBE_API_KEY` - For higher rate limits
   - `YOUTUBE_CIPHER_URL`, `YOUTUBE_CIPHER_PASSWORD` - yt-cipher server for Lavalink's YouTube plugin (defaults to the public instance; passed to the `lavalink` container, not the bot)

3. **Service URLs** (Docker internal by default):
   - `DATABASE_URL` - built by docker-compose.yml from `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`; set it in `.env` only for `npm run dev`
   - `LAVALINK_HOST`, `LAVALINK_PORT`, `LAVALINK_PASSWORD`

### Discord Developer Portal Requirements

**CRITICAL**: Enable these Privileged Gateway Intents in Discord Developer Portal:
- ✅ **MESSAGE CONTENT INTENT** (required for message handling)
- ✅ **SERVER MEMBERS INTENT** (required for member info)

Without these, the bot will not function correctly.

## Important Technical Details

### Music Streaming (Lavalink)

- **Architecture**: Bot sends commands → Lavalink extracts/streams audio → Discord voice
- **Platform Support**: YouTube, Spotify (converts to YouTube), SoundCloud, Bandcamp, Twitch
- **Queue Management**: Per-guild queue with loop modes (off, track, queue)
- **Voice Protocol**: Custom LavalinkVoiceClient implements Discord's VoiceProtocol
- **Event Handling**: trackStart, trackEnd, queueEnd, trackError, playerDestroy
- **Player Lifecycle**:
  1. User joins voice channel
  2. Bot creates player via `manager.createPlayer()`
  3. Player connects to voice channel
  4. Tracks added to queue
  5. Playback starts automatically if not playing
  6. Player destroyed on stop or disconnect

### Database Access Patterns

- **Connection Pooling**: PostgreSQL client with connection pool ([bot/src/database/client.ts](bot/src/database/client.ts))
- **Common Queries**:
  - Music channel check: `SELECT * FROM music_channels WHERE guild_id = $1 AND channel_id = $2 AND enabled = true`
  - User playlists: `SELECT * FROM user_playlists WHERE user_id = $1`
  - Music history: `SELECT * FROM music_history WHERE guild_id = $1 ORDER BY played_at DESC`
- **History Tracking**: music_history table for analytics
- **Indexes**: All lookup queries use indexed columns (guild_id, channel_id, user_id, enabled)

### Caching Strategy

There is no Redis; state the bot needs between restarts lives in PostgreSQL. In memory only:

   - Guild configurations
   - Active player states
   - Voice connection states

## Testing and Debugging

### Log Levels

Set `LOG_LEVEL` environment variable:
- `error` - Critical errors only
- `warn` - Warnings and errors
- `info` - General operational info (default)
- `debug` - Verbose debugging info

### Health Checks

```bash
# Bot health (process check)
docker compose exec discord-bot pgrep -f 'node dist/index.js'

# Lavalink health
curl -H "Authorization: youshallnotpass" http://localhost:2333/version

# PostgreSQL health
docker compose exec db sh -c 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

## Common Development Tasks

### Adding a New Slash Command

1. Create command file in `bot/src/commands/admin/` or `bot/src/commands/user/`
2. Implement command class with `data` (SlashCommandBuilder) and `execute` method
3. Register in `bot/src/index.ts` via `interactionHandler.registerCommand()`
4. Restart the bot — on `clientReady` it clears global commands and registers the set per guild ([bot/src/commands/registry.ts](bot/src/commands/registry.ts)); `guildCreate` does the same for newly joined guilds
5. Test in Discord server

### Modifying Database Schema

1. Add `bot/db/migrations/NNN_name.sql` (next number). Never edit a migration that is already merged.
2. The bot applies pending files on startup (`schema_migrations` records them), on new and existing databases alike.
3. Write statements so they are safe to run once on any deployment (`IF NOT EXISTS` where possible).

## Shared Rules

- DB: follows [docker_dev_conventions / DB 규칙 v1](https://github.com/JonPark0/docker_dev_conventions/blob/main/docs/database.md).
  Exceptions: migrations live in `bot/db/migrations` (the app's root, the image build context);
  postgres runs with reduced memory settings for the arm64 server.
- Check that document before changing the compose `db` service, `.env` variables, migrations or backups.
- Backups are not in this repo: the server's `~/site-backup/backup.sh` (`sites.conf` line `musicbot|musicbot-db|`) sends daily dumps to R2.

## Important Warnings

- **Discord Intents**: Bot will fail silently if MESSAGE CONTENT INTENT is not enabled
- **Lavalink Dependency**: Music features require Lavalink v4 server running before bot starts
- **Rate Limits**: Monitor YouTube/Spotify API quotas if using API keys
- **File Permissions**: Docker volumes need proper permissions for `/app/audio` and `/app/logs`
