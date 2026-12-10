ALTER TABLE public.user_starred_modules
  DROP CONSTRAINT user_starred_modules_star_order_check,
  ADD CONSTRAINT user_starred_modules_star_order_check CHECK (star_order BETWEEN 1 AND 8);

CREATE OR REPLACE FUNCTION public.check_max_starred_modules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF (SELECT COUNT(*) FROM public.user_starred_modules WHERE user_id = NEW.user_id) >= 8 THEN
    RAISE EXCEPTION 'Cannot star more than 8 modules. Please unstar a module first.';
  END IF;
  RETURN NEW;
END;
$$;
