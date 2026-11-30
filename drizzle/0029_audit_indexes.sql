CREATE INDEX IF NOT EXISTS "articles_people_idx" ON "articles" USING gin (("extracted_entities"->'people'));--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tenders_winner_idx" ON "tenders" USING btree ("winner");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tenders_code_org_idx" ON "tenders" USING btree ("code","org_name");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tenders_contract_idx" ON "tenders" USING btree ("contract_mnt" desc nulls last);