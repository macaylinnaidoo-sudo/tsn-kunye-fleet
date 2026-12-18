-- Demo and test logins in the live project (security assessment finding H3).
-- Run ONE block in the Supabase SQL editor. Nothing here deletes data.
-- Demo logins are the @tsnkunye.demo and @tsnfleet.demo emails and the demo driver numbers.

-- 1. LIST: who they are and when they last signed in.
select u.email, u.phone, p.role, c.name as company, u.last_sign_in_at, u.banned_until
from auth.users u
left join public.profiles p on p.id = u.id
left join public.companies c on c.id = p.company_id
where u.email ilike '%@tsnkunye.demo' or u.email ilike '%@tsnfleet.demo'
   or u.email ~ '^2799900010[1-3]@' or u.email ~ '^279990000[12]@'
order by u.email;

-- 2. PAUSE: block sign-in and end open sessions. Use after each demo.
-- update auth.users set banned_until = 'infinity'
-- where email ilike '%@tsnkunye.demo' or email ilike '%@tsnfleet.demo'
--    or email ~ '^2799900010[1-3]@' or email ~ '^279990000[12]@';
-- delete from auth.sessions where user_id in (select id from auth.users where banned_until = 'infinity');

-- 3. RESUME: allow sign-in again just before a demo.
-- update auth.users set banned_until = null
-- where email ilike '%@tsnkunye.demo' or email ilike '%@tsnfleet.demo'
--    or email ~ '^2799900010[1-3]@' or email ~ '^279990000[12]@';

-- Longer term: move demos to a separate free Supabase project (ISO fix F22) and delete these logins here.
