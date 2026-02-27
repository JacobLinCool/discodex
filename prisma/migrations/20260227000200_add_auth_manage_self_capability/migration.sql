-- Add auth self-management capability flag.
ALTER TABLE "user_group_policies"
ADD COLUMN "allow_auth_manage_self" BOOLEAN NOT NULL DEFAULT true;
