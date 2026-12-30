-- Expected counts exclude the one passthrough wrapper in listmonk.sql.
-- Run with -v ON_ERROR_STOP=1 -v templates=0 -v drafts=0 before starting
-- the server, then again with the expected number of saves after testing.
BEGIN READ ONLY;
SET LOCAL workbench.templates = :'templates';
SET LOCAL workbench.drafts = :'drafts';

DO $$
DECLARE
  expected_templates integer := current_setting('workbench.templates')::integer;
  expected_drafts integer := current_setting('workbench.drafts')::integer;
  saved_templates integer := (SELECT count(*) FROM templates WHERE id <> 1);
  saved_drafts integer := (SELECT count(*) FROM campaigns);
BEGIN
  IF saved_templates <> expected_templates OR saved_drafts <> expected_drafts THEN
    RAISE EXCEPTION 'Expected % templates and % drafts, found % and %',
      expected_templates, expected_drafts, saved_templates, saved_drafts;
  END IF;

  IF NOT EXISTS (SELECT FROM templates WHERE id = 1 AND is_default AND type = 'campaign'
                 AND body = '{{ template "content" . }}')
     OR (SELECT count(*) FROM lists) <> 1
     OR NOT EXISTS (SELECT FROM lists WHERE id = 1 AND type = 'private' AND status = 'active'
                    AND name = 'Empty test audience') THEN
    RAISE EXCEPTION 'Missing HTML wrapper or unexpected list configuration';
  END IF;

  IF EXISTS (SELECT FROM subscribers) OR EXISTS (SELECT FROM subscriber_lists)
     OR EXISTS (SELECT FROM campaigns WHERE status <> 'draft' OR send_at IS NOT NULL
                OR started_at IS NOT NULL OR sent <> 0 OR to_send <> 0 OR archive
                OR template_id IS DISTINCT FROM 1)
     OR EXISTS (SELECT FROM campaign_lists WHERE list_id IS DISTINCT FROM 1)
     OR (SELECT count(*) FROM campaign_lists) <> saved_drafts THEN
    RAISE EXCEPTION 'Expected only unscheduled, unsent drafts on empty list 1';
  END IF;

  IF (SELECT count(*) FROM users) <> 1 OR NOT EXISTS (
    SELECT FROM users u JOIN roles r ON r.id = u.user_role_id
    WHERE u.username = 'workbench' AND u.type = 'api' AND u.status = 'enabled'
      AND NOT u.password_login AND u.list_role_id IS NULL AND r.id <> 1
      AND r.permissions <@ ARRAY[
        'lists:get_all', 'campaigns:get_all', 'campaigns:manage_all',
        'media:get', 'media:manage', 'templates:get', 'templates:manage'
      ]
  ) THEN
    RAISE EXCEPTION 'Unexpected user or permissions in the draft-only fixture';
  END IF;

  IF (SELECT count(*) FROM settings WHERE key IN ('smtp', 'messengers', 'app.notify_emails')
      AND value = '[]') <> 3
     OR NOT EXISTS (SELECT FROM settings WHERE key = 'app.check_updates' AND value = 'false')
     OR NOT EXISTS (SELECT FROM settings WHERE key = 'app.root_url' AND value = '"http://127.0.0.1:19090"') THEN
    RAISE EXCEPTION 'Expected loopback URLs with mail and updates disabled';
  END IF;

  RAISE NOTICE 'Verified % templates, % drafts, no subscribers, schedules or sends', saved_templates, saved_drafts;
END $$;
COMMIT;
