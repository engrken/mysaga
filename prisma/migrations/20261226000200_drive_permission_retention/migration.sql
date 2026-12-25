-- SAGA no longer treats routine entitlement removal as provider ACL revocation.
-- PRESERVED means the SAGA relationship ended while the existing Drive grant remains.
ALTER TYPE "GoogleDrivePermissionStatus" ADD VALUE IF NOT EXISTS 'PRESERVED';
