-- « Faire confiance à ce service » : ses écritures partent sans validation humaine, chacune reste journalisée.
ALTER TABLE environments ADD COLUMN IF NOT EXISTS trusted BOOLEAN NOT NULL DEFAULT FALSE;
