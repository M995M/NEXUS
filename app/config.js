// Public metadata feed. Authorize your own catalog and download files before adding sources.
// PS4: run python3 tools/nexus-configure-ps4.py from this app directory.
// Pippo can be configured with a permitted catalog JSON URL (see src/catalog/schema.js).
export const DEFAULT_SOURCES = [
  {name: 'DLPSGames', url: 'https://dlpsgame.com/wp-json/wp/v2/posts?categories=63019', format: 'wordpress-metadata', category: 'ps5'},
];
export const ALLOW_HTTP = false;
