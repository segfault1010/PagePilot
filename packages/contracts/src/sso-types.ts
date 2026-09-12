import { z } from "zod";
import { isoDateTimeSchema } from "./database-types.js";

/**
 * Task 7.5: Enterprise SAML 2.0 / SSO Readiness Contracts.
 * 
 * Strict boundary rules:
 * 1. Automatic JIT role is restricted to 'member' | 'viewer'; 'admin' is strictly forbidden.
 * 2. sso_domains.verification_token_hash is the only persisted form; never expose plaintext tokens.
 * 3. Client APIs project safe metadata only (ssoDomainResponseSchema), stripping verification_token_hash.
 * 4. idp_certificate and idp_secondary_certificate are public X.509 verification certificates,
 *    not private credentials, safe to store server-side as configuration material.
 */

export const SSO_DEFAULT_ROLES = ["member", "viewer"] as const;
export const ssoDefaultRoleSchema = z.enum(SSO_DEFAULT_ROLES);
export type SsoDefaultRole = z.infer<typeof ssoDefaultRoleSchema>;

export const SSO_VERIFICATION_STATUSES = ["pending", "verified", "failed"] as const;
export const ssoVerificationStatusSchema = z.enum(SSO_VERIFICATION_STATUSES);
export type SsoVerificationStatus = z.infer<typeof ssoVerificationStatusSchema>;

export const ssoConnectionSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  idpEntityId: z.string().min(1, "IdP Entity ID is required"),
  idpSsoUrl: z.string().url("Valid IdP SSO URL is required"),
  idpCertificate: z.string().min(1, "IdP public X.509 verification certificate is required"),
  idpSecondaryCertificate: z.string().nullable().optional(),
  spEntityId: z.string().min(1, "SP Entity ID is required"),
  spAcsUrl: z.string().url("Valid SP ACS URL is required"),
  isActive: z.boolean().default(false),
  enforceSso: z.boolean().default(false),
  allowJitProvisioning: z.boolean().default(true),
  defaultRole: ssoDefaultRoleSchema.default("member"),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type SsoConnection = z.infer<typeof ssoConnectionSchema>;

export const ssoDomainSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  connectionId: z.string().uuid(),
  domain: z.string().toLowerCase().min(1, "Domain is required"),
  verificationTokenHash: z.string().min(1, "Verification token hash is required"),
  verificationStatus: ssoVerificationStatusSchema.default("pending"),
  verifiedAt: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type SsoDomain = z.infer<typeof ssoDomainSchema>;

/**
 * Safe client projection of SSO domain.
 * Strictly excludes `verificationTokenHash` so it is never returned over API or exposed in the browser.
 */
export const ssoDomainResponseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  connectionId: z.string().uuid(),
  domain: z.string().toLowerCase().min(1),
  verificationStatus: ssoVerificationStatusSchema,
  verifiedAt: isoDateTimeSchema.nullable().optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});
export type SsoDomainResponse = z.infer<typeof ssoDomainResponseSchema>;

export const idpMetadataInputSchema = z
  .object({
    metadataUrl: z.string().url("Invalid IdP metadata URL").optional(),
    metadataXml: z.string().min(1, "Metadata XML cannot be empty").optional(),
    manualConfig: z
      .object({
        entityId: z.string().min(1, "Entity ID is required"),
        ssoUrl: z.string().url("SSO URL must be a valid URL"),
        certificate: z.string().min(1, "Public certificate is required"),
      })
      .optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.metadataUrl && !data.metadataXml && !data.manualConfig) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "At least one IdP metadata source (metadataUrl, metadataXml, or manualConfig) must be provided.",
      });
    }
  });
export type IdpMetadataInput = z.infer<typeof idpMetadataInputSchema>;

export const parsedIdpMetadataSchema = z.object({
  entityId: z.string().min(1),
  ssoUrl: z.string().url(),
  certificate: z.string().min(1),
  secondaryCertificate: z.string().optional(),
  nameIdFormat: z.string().optional(),
});
export type ParsedIdpMetadata = z.infer<typeof parsedIdpMetadataSchema>;

export const spConfigurationSchema = z.object({
  entityId: z.string().min(1),
  acsUrl: z.string().url(),
  sloUrl: z.string().url().optional(),
  metadataUrl: z.string().url().optional(),
});
export type SpConfiguration = z.infer<typeof spConfigurationSchema>;

export const ssoProviderConfigSchema = z.object({
  providerType: z.enum(["mock", "supabase", "custom"]),
  enabled: z.boolean(),
  supportsJit: z.boolean(),
  supportsSlo: z.boolean(),
});
export type SsoProviderConfig = z.infer<typeof ssoProviderConfigSchema>;

export const SSO_ERROR_CODES = {
  SSO_NOT_ENABLED: "SSO_NOT_ENABLED",
  SSO_FEATURE_DISABLED: "SSO_FEATURE_DISABLED",
  DOMAIN_NOT_VERIFIED: "DOMAIN_NOT_VERIFIED",
  DOMAIN_ALREADY_CLAIMED: "DOMAIN_ALREADY_CLAIMED",
  SAML_ASSERTION_EXPIRED: "SAML_ASSERTION_EXPIRED",
  SAML_SIGNATURE_INVALID: "SAML_SIGNATURE_INVALID",
  SAML_REPLAY_DETECTED: "SAML_REPLAY_DETECTED",
  JIT_PROVISIONING_DISABLED: "JIT_PROVISIONING_DISABLED",
  SSO_USER_NOT_PROVISIONED: "SSO_USER_NOT_PROVISIONED",
  INVALID_DEFAULT_ROLE: "INVALID_DEFAULT_ROLE",
  SSO_UNAUTHORIZED: "SSO_UNAUTHORIZED",
  SSO_ENTITLEMENT_REQUIRED: "SSO_ENTITLEMENT_REQUIRED",
} as const;
export type SsoErrorCode = (typeof SSO_ERROR_CODES)[keyof typeof SSO_ERROR_CODES];
