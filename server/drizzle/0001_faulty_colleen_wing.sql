CREATE TABLE "vote_notes" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" text NOT NULL,
	"voter" text NOT NULL,
	"support" boolean NOT NULL,
	"reason" text,
	"mandate" text,
	"agent" text,
	"tx_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
