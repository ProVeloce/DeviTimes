CREATE TABLE IF NOT EXISTS "branches" (
  "id" text PRIMARY KEY NOT NULL,
  "name" text NOT NULL,
  "code" text NOT NULL UNIQUE,
  "address" text,
  "phone" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branches_code_idx" ON "branches" ("code");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "branch_stocks" (
  "id" text PRIMARY KEY NOT NULL,
  "branch_id" text NOT NULL REFERENCES "branches"("id") ON DELETE CASCADE,
  "product_id" text NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "variant_id" text REFERENCES "product_variants"("id") ON DELETE CASCADE,
  "stock_quantity" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branch_stocks_branch_id_idx" ON "branch_stocks" ("branch_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "branch_stocks_product_id_idx" ON "branch_stocks" ("product_id");--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "branch_id" text REFERENCES "branches"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN IF NOT EXISTS "branch_id" text REFERENCES "branches"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "stock_history" ADD COLUMN IF NOT EXISTS "branch_id" text REFERENCES "branches"("id") ON DELETE SET NULL;
