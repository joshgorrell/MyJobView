ALTER TABLE public.company_offices ADD COLUMN IF NOT EXISTS google_review_url text;
ALTER TABLE public.company_offices ADD CONSTRAINT company_offices_google_review_url_check CHECK (google_review_url IS NULL OR google_review_url ~* '^https://(g[.]page|search[.]google[.]com|maps[.]app[.]goo[.]gl|www[.]google[.]com)/');
