-- Merchant Officer Lead and Merchant Head can initiate requests too.
-- Merchant Officer requests are endorsed by the Merchant Officer Lead, Merchant Officer Lead
-- requests by the Merchant Head, and Merchant Head requests by the Divisional Head.
ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_initiator_role_check;
ALTER TABLE applications ADD CONSTRAINT applications_initiator_role_check
  CHECK (initiator_role IN ('RM','ANM','MERCHANT_OFFICER','MERCHANT_OFFICER_LEAD','MERCHANT_HEAD'));
