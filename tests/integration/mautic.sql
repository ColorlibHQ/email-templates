-- Independent checks against the actual Mautic schema, before and after the API tests.
DELIMITER //
BEGIN NOT ATOMIC
  IF EXISTS (SELECT 1 FROM leads) OR EXISTS (SELECT 1 FROM lead_lists)
    OR EXISTS (SELECT 1 FROM campaigns) OR EXISTS (SELECT 1 FROM email_list_xref) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unexpected Mautic contacts, segments or campaigns';
  END IF;
  IF EXISTS (SELECT 1 FROM email_stats) OR EXISTS (SELECT 1 FROM message_queue)
    OR EXISTS (SELECT 1 FROM email_copies) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unexpected Mautic delivery activity';
  END IF;
  IF EXISTS (
    SELECT 1 FROM emails
    WHERE email_type IS NULL OR email_type <> 'template'
      OR is_published <> 0 OR public_preview IS NULL OR public_preview <> 0
      OR publish_up IS NOT NULL OR publish_down IS NOT NULL OR variant_start_date IS NOT NULL
      OR continue_sending <> 0 OR sent_count <> 0 OR variant_sent_count <> 0
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Expected only unpublished, unscheduled private templates';
  END IF;
END//
DELIMITER ;
SELECT COUNT(*) FROM emails;
