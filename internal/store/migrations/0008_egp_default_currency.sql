-- Egyptian pound becomes the default currency. Workspaces still using the
-- previous seeded USD default are moved once to EGP; users can switch back at
-- any time in Settings.
UPDATE settings
SET value = 'EGP'
WHERE key = 'currency' AND UPPER(TRIM(value)) = 'USD';
