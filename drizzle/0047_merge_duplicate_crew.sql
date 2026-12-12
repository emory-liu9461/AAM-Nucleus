-- Merge duplicate crew cards: the same person twice in one business (same name), usually a card made
-- before they had a login (no email, booked on the work) plus one made when they got their login.
-- The card booked on the most work is kept, gets the login's email and any missing details, and takes
-- over the other's bookings and checklist items; the other is switched off. Names with two different
-- emails are two different people and are left alone.
DO $$
DECLARE
  g record;
  keep uuid;
  dup uuid;
BEGIN
  FOR g IN
    SELECT s.business_id, lower(trim(s.name)) AS n
    FROM staff_members s
    WHERE s.active
    GROUP BY 1, 2
    HAVING count(*) > 1
       AND count(DISTINCT lower(trim(nullif(trim(s.email), '')))) <= 1
  LOOP
    SELECT s.id INTO keep
    FROM staff_members s
    WHERE s.active AND s.business_id = g.business_id AND lower(trim(s.name)) = g.n
    ORDER BY (SELECT count(*) FROM event_staff e WHERE e.staff_id = s.id) DESC, s.created_at
    LIMIT 1;

    FOR dup IN
      SELECT s.id FROM staff_members s
      WHERE s.active AND s.business_id = g.business_id AND lower(trim(s.name)) = g.n AND s.id <> keep
    LOOP
      UPDATE staff_members k SET
        email = coalesce(nullif(trim(k.email), ''), d.email),
        phone = coalesce(nullif(trim(k.phone), ''), d.phone),
        title = coalesce(nullif(trim(k.title), ''), d.title),
        hourly_cost = coalesce(k.hourly_cost, d.hourly_cost)
      FROM staff_members d
      WHERE k.id = keep AND d.id = dup;

      INSERT INTO event_staff (event_id, staff_id, role, invited_at, invite_error, response, responded_at, response_note)
        SELECT e.event_id, keep, e.role, e.invited_at, e.invite_error, e.response, e.responded_at, e.response_note FROM event_staff e WHERE e.staff_id = dup
        ON CONFLICT DO NOTHING;
      DELETE FROM event_staff WHERE staff_id = dup;

      UPDATE job_checklist_items SET assignee_id = keep WHERE assignee_id = dup;
      UPDATE job_checklist_items SET assignee_ids = (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM unnest(array_replace(assignee_ids, dup, keep)) x) WHERE dup = ANY(assignee_ids);
      UPDATE job_checklist_items SET excluded_ids = (SELECT coalesce(array_agg(DISTINCT x), '{}') FROM unnest(array_replace(excluded_ids, dup, keep)) x) WHERE dup = ANY(excluded_ids);

      -- Off, and no email, so logins and crew sync never pick it again.
      UPDATE staff_members SET active = false, email = NULL WHERE id = dup;
    END LOOP;
  END LOOP;
END $$;
