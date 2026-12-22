// Dashboard configuration. Both values are safe to publish: the anon key can
// only read (row level security), and the ingest endpoint only accepts replay IDs.
window.SDH_CONFIG = {
  SUPABASE_URL: "https://syborvypqgtgviixpnrg.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable__ZSdlY01M3idxDxW6lRhbQ_6ksMmIsw",
  INGEST_URL: "https://syborvypqgtgviixpnrg.supabase.co/functions/v1/ingest",

  PAGE_SIZE: 20,
  IMPORT_MAX_PAGES: 10,   // 50 replays per page of Showdown's replay search
  IMPORT_DELAY_MS: 1200,  // pause between ingest calls during an import
};
