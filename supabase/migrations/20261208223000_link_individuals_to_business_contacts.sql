-- An individual may belong to an existing business in the same dealer.
-- Retain the individual's company name and transaction history if the business is removed.
ALTER TABLE public.contacts
  ADD COLUMN business_contact_id uuid,
  ADD CONSTRAINT contacts_business_contact_same_org_fk
    FOREIGN KEY (organization_id, business_contact_id)
    REFERENCES public.contacts (organization_id, id)
    ON DELETE SET NULL (business_contact_id),
  ADD CONSTRAINT contacts_business_contact_not_self
    CHECK (business_contact_id IS NULL OR business_contact_id <> id);

CREATE INDEX contacts_business_contact_idx
  ON public.contacts (organization_id, business_contact_id)
  WHERE business_contact_id IS NOT NULL;
