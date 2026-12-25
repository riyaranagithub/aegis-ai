-- Additive enum migration adding least-privilege VIEWER role
ALTER TYPE "UserRole" ADD VALUE IF NOT EXISTS 'VIEWER';
