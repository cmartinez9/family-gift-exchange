ALTER TABLE "items" ADD COLUMN "copied_from_item_id" uuid;--> statement-breakpoint
CREATE INDEX "items_copied_from_idx" ON "items" USING btree ("family_id","owner_id","copied_from_item_id") WHERE "items"."archived_at" is null;
