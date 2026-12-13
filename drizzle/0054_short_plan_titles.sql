-- Short plan titles: the old long labels become a short title, with the how-to moved into the notes
-- (notes someone already wrote are kept, after it).
UPDATE "job_checklist_items" AS i SET
  "label" = m.new_label,
  "detail" = CASE
    WHEN coalesce(i."detail", '') = '' OR position(i."detail" in coalesce(m.new_detail, '')) > 0 THEN coalesce(m.new_detail, i."detail")
    WHEN m.new_detail IS NULL THEN i."detail"
    ELSE m.new_detail || E'\n' || i."detail"
  END
FROM (VALUES
  ('Walk the job with the customer and confirm exactly which walls, ceilings and trim are being painted', 'Confirm the scope', 'With the customer: exactly which walls, ceilings and trim are being painted'),
  ('Move furniture to the middle of the room or out; take down art, curtains and wall plates', 'Move furniture', 'To the middle of the room or out; take down art, curtains and wall plates'),
  ('Tarps / drop cloths laid over every floor in the work area, edges taped down, no gaps or trip hazards', 'Lay tarps', 'Drop cloths over every floor in the work area, edges taped down, no gaps or trip hazards'),
  ('Furniture and fixtures covered with plastic', 'Cover furniture', 'Furniture and fixtures covered with plastic'),
  ('Trim, windows, outlets and edges masked with tape', 'Mask edges', 'Trim, windows, outlets and edges masked with tape'),
  ('Check every can against the spec before opening: brand, colour name and code, sheen', 'Check the paint', 'Every can against the spec before opening: brand, colour name and code, sheen. Colour and sheen: (fill in, e.g. Benjamin Moore Hale Navy HC-154, eggshell)'),
  ('Box the paint (mix cans of the same colour together) so the colour is even', 'Box the paint', 'Mix cans of the same colour together so the colour is even'),
  ('Prep: fill holes and cracks, sand, clean, spot-prime patches', 'Patch and sand', 'Fill holes and cracks, sand, clean, spot-prime patches'),
  ('Ceilings: cut in the edges, then roll', 'Paint ceilings', 'Cut in the edges, then roll. Colour and sheen: (fill in)'),
  ('Walls: cut in at ceiling, corners and trim, then roll the first coat', 'Walls: first coat', 'Cut in at ceiling, corners and trim, then roll'),
  ('Walls: second coat once the first is dry; check coverage', 'Walls: second coat', 'Once the first is dry; check coverage'),
  ('Trim, doors and baseboards: light sand, then paint', 'Paint trim and doors', 'Light sand, then paint trim, doors and baseboards'),
  ('Pull tape, touch up, and check every wall in good light (no holidays, drips or lap marks)', 'Touch up', 'Pull tape, touch up, check every wall in good light (no holidays, drips or lap marks)'),
  ('Put back wall plates, hardware, art and furniture', 'Put things back', 'Wall plates, hardware, art and furniture'),
  ('Clean up: tarps and plastic removed, no paint on floors, brushes cleaned off-site', 'Clean up', 'Tarps and plastic removed, no paint on floors, brushes cleaned off-site'),
  ('After photos taken', 'After photos', NULL),
  ('Walk the customer through the finished work and leave leftover paint labelled', 'Final walkthrough', 'Walk the customer through the finished work; leave leftover paint labelled'),
  ('Confirm the rooms and areas included and any special requests with the customer', 'Confirm the areas', 'Rooms and areas included and any special requests, with the customer'),
  ('Note anything fragile, valuable or off-limits before starting', 'Note fragile items', 'Anything fragile, valuable or off-limits, before starting'),
  ('Right products for each surface (stone, wood, stainless); test in a hidden spot first', 'Check products', 'Right products for each surface (stone, wood, stainless); test in a hidden spot first'),
  ('Kitchen: counters, sink, appliance fronts, stovetop, cabinet fronts, floor', 'Kitchen', 'Counters, sink, appliance fronts, stovetop, cabinet fronts, floor'),
  ('Bathrooms: toilet, tub/shower, sink, mirrors, floor', 'Bathrooms', 'Toilet, tub/shower, sink, mirrors, floor'),
  ('Living areas and bedrooms: dust, vacuum, mop, make beds if asked', 'Living areas and bedrooms', 'Dust, vacuum, mop, make beds if asked'),
  ('Walk every room against this list; empty bins', 'Final check', 'Walk every room against this list; empty bins'),
  ('Lights off, doors locked, alarm set as instructed', 'Lock up', 'Lights off, doors locked, alarm set as instructed'),
  ('Walk the job with the customer and confirm the exact scope', 'Confirm the scope', 'Walk the job with the customer and confirm the exact scope'),
  ('Safety: PPE, ladders checked, power or water off where needed', 'Safety check', 'PPE, ladders checked, power or water off where needed'),
  ('Floors and furniture in the work area protected (tarps, runners, plastic)', 'Protect the area', 'Floors and furniture in the work area protected (tarps, runners, plastic)'),
  ('Materials on site match the spec (model, size, colour, finish)', 'Check materials', 'Materials on site match the spec (model, size, colour, finish)'),
  ('Work checked against the scope and the customer''s photos or drawings', 'Check the work', 'Against the scope and the customer''s photos or drawings'),
  ('Clean up: debris removed, area swept or vacuumed', 'Clean up', 'Debris removed, area swept or vacuumed'),
  ('Walk the customer through the finished work', 'Final walkthrough', 'Walk the customer through the finished work'),
  ('Order / pick up materials', 'Pick up materials', NULL),
  ('Prep / load the truck: materials, tools, drop cloths', 'Load the truck', 'Materials, tools, drop cloths'),
  ('Travel to site and unload', 'Travel to site', 'Drive to the job and unload'),
  ('Final touch-ups, clean up and walkthrough with the customer', 'Final walkthrough', 'Touch-ups, clean up and walk the customer through the work')
) AS m(old_label, new_label, new_detail)
WHERE i."label" = m.old_label;
