-- Voice notes on driver issue reports. The audio sits in the private 'photos' bucket
-- under the driver's own folder, so the existing upload and can_see_photo read rules apply.
alter table public.issues add column if not exists voice_path text;
