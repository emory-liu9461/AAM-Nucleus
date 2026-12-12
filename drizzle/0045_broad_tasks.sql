-- Take broad categories ("Labour", "Work", "Painting"…) off job checklists: they're quote categories,
-- not tasks the crew can tick off. Only items nobody has ticked off.
DELETE FROM "job_checklist_items"
WHERE "done_at" IS NULL
  AND "position" >= 0
  AND trim("label") ~* '^(general\s+|on[- ]site\s+)?(labou?r|work|crew( time)?|hours?|time|install(ation)?|services?|painting|cleaning|job|misc(ellaneous)?)(\s+(cost|costs|charge|charges|hours?|time|rate))?[.:]?$';
