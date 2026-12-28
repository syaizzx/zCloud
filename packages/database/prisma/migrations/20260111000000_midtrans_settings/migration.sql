ALTER TABLE "auth_integrations" DROP CONSTRAINT "auth_integrations_id_check";
ALTER TABLE "auth_integrations" ADD CONSTRAINT "auth_integrations_id_check" CHECK ("id" IN ('smtp', 'google', 'github', 'discord', 'midtrans'));
