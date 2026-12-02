-- AI Call Answering - the API keys now live in the AI module.
-- A fallback's key is no longer stored here: acall_fallback_keys keeps only each
-- account's own state (agent, tools, webhook), matched by id to the key the AI
-- module holds (it copied these rows' keys across under the same ids). A state
-- row is made when setup first has something to keep, with no key of its own, so
-- the column that used to hold it must accept NULL. The column itself stays,
-- unread, so a rollback finds every key where it was.
ALTER TABLE "acall_fallback_keys" ALTER COLUMN "api_key_encrypted" DROP NOT NULL;
