-- How often a thing is serviced.
--
-- Not every asset has a service schedule — a table does not, a chiller does.
-- So the schedule hangs on the asset itself, and an asset with no cadence
-- simply does not appear on the calendar.
--
--   maintenance_cadence  how often it is serviced: monthly, quarterly,
--                        half_yearly, annual. Null means no schedule.
--   maintenance_task     what is done — "Cleaning", "Servicing". The thing
--                        being serviced and the work being done are two
--                        different things: a "gas burner" is the asset, and
--                        "cleaning" is what is done to it.
--   maintenance_since    the day the cycle runs from. The next service is a
--                        cadence after this day, so a service that is done
--                        moves the next one along with it.

alter table assets
  add column if not exists maintenance_cadence text
    check (maintenance_cadence in ('monthly', 'quarterly', 'half_yearly', 'annual')),
  add column if not exists maintenance_task text,
  add column if not exists maintenance_since date;
